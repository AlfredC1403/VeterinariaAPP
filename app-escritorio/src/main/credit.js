import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { flag, money } from './items.js';
import { operationId } from './inventory.js';
import { checkPayments } from './payments.js';
import { pageOf } from './list-page.js';
import { requireCashForVoid, requireOpenCash } from './cash.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { formatMoney } from '../renderer/js/shared/format.js';
import { cleanText } from '../renderer/js/shared/items.js';
import { branchPrefix, reasonProblem } from '../renderer/js/shared/sales.js';
import {
  CUSTOMER_NOT_FOUND,
  customerKey,
  customerNameProblem,
  DUPLICATE_IDENTITY,
  identityKey,
  identityProblem,
  NOTHING_OWED,
  PAYMENT_ALREADY_VOIDED,
  PAYMENT_REPEATED,
  paymentCode,
  phoneProblem,
  ZERO_LIMIT,
} from '../renderer/js/shared/credit.js';

const CUSTOMER_MISSING = 'No se encontró el cliente. Volver a la lista de clientes.';
const PAYMENT_MISSING = 'No se encontró el abono. Volver a abrir el cliente.';
const VOID_REPEATED = 'Esta anulación ya se registró para otro abono. Volver a abrir el cliente para ver su saldo.';
const STATUSES = ['active', 'inactive', 'all'];
const SEARCH_MAX = 80;
const SEARCH_LIMIT = 10;
const LIKE_ESCAPE = /[\\%_]/g;
// Clientes: activos primero y por nombre. La tabla customers va con el alias c en las consultas de listas.
const CUSTOMER_ORDER = 'c.active DESC, c.name_key, c.id';

const fromRow = (row, balance) => ({
  id: row.id,
  name: row.name,
  identity: row.identity,
  phone: row.phone,
  creditLimitCents: row.credit_limit_cents,
  balanceCents: balance,
  active: row.active === 1,
});

const snapshot = (c) => ({ name: c.name, identity: c.identity, phone: c.phone, creditLimitCents: c.creditLimitCents });

// Con el cliente como valor fijo, SQLite filtra cada parte de la vista por su índice; en una subconsulta
// correlacionada o en un JOIN con la vista agrupada, recorre todos los movimientos.
export function balanceOf(db, customerId) {
  return db.prepare('SELECT coalesce(sum(amount_cents), 0) FROM customer_balance_moves WHERE customer_id = ?').pluck().get(customerId);
}

// Saldo de cada cliente con movimientos, en una sola pasada.
function allBalances(db) {
  const rows = db.prepare('SELECT customer_id, sum(amount_cents) FROM customer_balance_moves GROUP BY customer_id').raw().all();
  return new Map(rows);
}

// field: junto a qué campo va el aviso, como customerId en la venta.
export function findCustomer(db, id, field = null) {
  const row = Number.isSafeInteger(id) && id > 0 ? db.prepare('SELECT * FROM customers WHERE id = ?').get(id) : undefined;
  if (!row) throw new UserError(CUSTOMER_MISSING, { code: CUSTOMER_NOT_FOUND, field });
  return fromRow(row, balanceOf(db, row.id));
}

function optionalText(value, problemOf, field) {
  if (value !== null && value !== undefined && typeof value !== 'string') throw new TypeError(`${field} tiene que ser texto`);
  const problem = problemOf(value);
  if (problem) throw new UserError(problem, { field });
  return cleanText(value) || null;
}

function checkCustomer(db, args, exceptId = null) {
  const problem = customerNameProblem(args.name);
  if (problem) throw new UserError(problem, { field: 'name' });
  const values = {
    name: cleanText(args.name),
    identity: optionalText(args.identity, identityProblem, 'identity'),
    phone: optionalText(args.phone, phoneProblem, 'phone'),
    creditLimitCents: money(args.creditLimitCents, 'creditLimitCents', { empty: 'Ingresar el límite de crédito.', zero: ZERO_LIMIT }),
  };
  if (values.identity) {
    const other = db.prepare('SELECT id FROM customers WHERE identity_key = ? AND id IS NOT ?').get(identityKey(values.identity), exceptId);
    if (other) throw new UserError(DUPLICATE_IDENTITY, { field: 'identity' });
  }
  return values;
}

// owingIds: los clientes con saldo pendiente, solo para el filtro owing.
function customerFilter(args, owingIds = []) {
  const where = ['1'];
  const params = [];
  const status = STATUSES.includes(args.status) ? args.status : 'active';
  if (status !== 'all') where.push(`c.active = ${status === 'active' ? 1 : 0}`);
  const text = typeof args.search === 'string' ? args.search.trim().slice(0, SEARCH_MAX) : '';
  if (text) {
    const like = (key) => `%${key.replace(LIKE_ESCAPE, (c) => `\\${c}`)}%`;
    const identity = identityKey(text);
    where.push(`(c.name_key LIKE ? ESCAPE '\\'${identity ? " OR c.identity_key LIKE ? ESCAPE '\\'" : ''})`);
    params.push(like(customerKey(text)));
    if (identity) params.push(like(identity));
  }
  if (args.owing === 'owing') {
    where.push('c.id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(owingIds));
  }
  return { where: where.join(' AND '), params };
}

// Clientes con búsqueda por nombre o identidad, filtro por estado y por saldo, y paginación (RD-18). Con showId
// devuelve la página donde está ese cliente. anyCustomer dice si hay alguno, aunque no se muestre.
export function listCustomers(db, args = {}) {
  const balances = allBalances(db);
  const owing = [...balances].filter(([, balance]) => balance > 0);
  const owingIds = owing.map(([id]) => id);
  const { where, params } = customerFilter(args, owingIds);
  const from = 'customers c';
  const total = db
    .prepare(`SELECT count(*) FROM ${from} WHERE ${where}`)
    .pluck()
    .get(...params);
  const page = pageOf(db, { from, where, params, order: CUSTOMER_ORDER, id: args.showId, pageSize: args.pageSize }) ?? args.page;
  const info = pageInfo({ total, page, pageSize: args.pageSize });
  const rows = db
    .prepare(`SELECT c.* FROM customers c WHERE ${where} ORDER BY ${CUSTOMER_ORDER} LIMIT ? OFFSET ?`)
    .all(...params, info.pageSize, info.offset);
  const owed = owing.reduce((sum, [, balance]) => sum + balance, 0);
  const anyCustomer = total > 0 || Boolean(db.prepare('SELECT 1 FROM customers LIMIT 1').get());
  return {
    rows: rows.map((row) => fromRow(row, balances.get(row.id) ?? 0)),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
    anyCustomer,
    owedCents: owed,
  };
}

// Clientes activos para elegir al vender a crédito, por nombre o identidad; la identidad exacta va primero.
export function searchCustomers(db, args = {}) {
  const text = typeof args.search === 'string' ? args.search.trim().slice(0, SEARCH_MAX) : '';
  if (!text) return { rows: [] };
  const { where, params } = customerFilter({ search: text, status: 'active' });
  // Un texto sin letras ni números no es una identidad: entonces solo ordena por nombre.
  const identity = identityKey(text);
  const exactFirst = identity ? 'c.identity_key IS ? DESC, ' : '';
  const rows = db
    .prepare(`SELECT c.* FROM customers c WHERE ${where} ORDER BY ${exactFirst}c.name_key, c.id LIMIT ?`)
    .all(...params, ...(identity ? [identity] : []), SEARCH_LIMIT);
  return { rows: rows.map((row) => fromRow(row, balanceOf(db, row.id))) };
}

export function getCustomer(db, args = {}) {
  return findCustomer(db, args.id);
}

// Historial del cliente: cada compra a crédito, abono, devolución y anulación, de la más reciente a la más antigua,
// con el saldo que dejó cada una (RD-18).
export function listCustomerHistory(db, args = {}) {
  const customer = findCustomer(db, args.customerId);
  const total = db.prepare('SELECT count(*) FROM customer_movements WHERE customer_id = ?').pluck().get(customer.id);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT m.*, u.full_name AS user_name, pv.id AS payment_voided FROM (
         SELECT *, sum(amount_cents) OVER (ORDER BY created_at, rank, code, id ROWS UNBOUNDED PRECEDING) AS balance_after
         FROM customer_movements WHERE customer_id = ?
       ) m JOIN users u ON u.id = m.user_id
       LEFT JOIN credit_payment_voids pv ON m.kind = 'payment' AND pv.payment_id = m.ref_id
       ORDER BY m.created_at DESC, m.rank DESC, m.code DESC, m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(customer.id, info.pageSize, info.offset);
  const methods = db.prepare('SELECT method, amount_cents FROM credit_payment_methods WHERE payment_id = ? ORDER BY id');
  return {
    customer,
    rows: rows.map((r) => ({
      kind: r.kind,
      refId: r.ref_id,
      code: r.code,
      amountCents: r.amount_cents,
      balanceAfterCents: r.balance_after,
      createdAt: r.created_at,
      userName: r.user_name,
      note: r.note,
      voided: r.payment_voided !== null,
      payments: r.kind === 'payment' ? methods.all(r.ref_id).map((p) => ({ method: p.method, amountCents: p.amount_cents })) : null,
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

export function createCustomer(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const v = checkCustomer(db, args);
    const id = db
      .prepare(
        `INSERT INTO customers (name, name_key, identity, identity_key, phone, credit_limit_cents, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.name,
        customerKey(v.name),
        v.identity,
        v.identity ? identityKey(v.identity) : null,
        v.phone,
        v.creditLimitCents,
        at.toISOString(),
        at.toISOString(),
      ).lastInsertRowid;
    const created = findCustomer(db, Number(id));
    recordAudit(db, { actor, action: 'customer_created', entity: 'customer', entityId: created.id, after: snapshot(created), at });
    return created;
  })();
}

// Audita solo lo que cambió, con el valor anterior y el nuevo (RD-33). Sin cambios no guarda ni audita.
export function updateCustomer(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const before = findCustomer(db, args.id);
    const v = checkCustomer(db, args, before.id);
    const old = snapshot(before);
    const changed = Object.keys(old).filter((key) => old[key] !== v[key]);
    if (!changed.length) return before;
    db.prepare(
      `UPDATE customers SET name = ?, name_key = ?, identity = ?, identity_key = ?, phone = ?, credit_limit_cents = ?,
         updated_at = ?, change_count = change_count + 1 WHERE id = ?`,
    ).run(
      v.name,
      customerKey(v.name),
      v.identity,
      v.identity ? identityKey(v.identity) : null,
      v.phone,
      v.creditLimitCents,
      at.toISOString(),
      before.id,
    );
    recordAudit(db, {
      actor,
      action: 'customer_updated',
      entity: 'customer',
      entityId: before.id,
      before: Object.fromEntries(changed.map((key) => [key, old[key]])),
      after: Object.fromEntries(changed.map((key) => [key, v[key]])),
      at,
    });
    return findCustomer(db, before.id);
  })();
}

// Desactivar no borra (RD-27): el cliente ya no compra a crédito, pero conserva su historial y puede abonar.
export function setCustomerActive(db, actor, args = {}, { now = () => new Date() } = {}) {
  const active = flag(args.active, 'active');
  const at = now();
  return db.transaction(() => {
    const before = findCustomer(db, args.id);
    if (before.active === active) return before;
    db.prepare('UPDATE customers SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?').run(
      active ? 1 : 0,
      at.toISOString(),
      before.id,
    );
    recordAudit(db, {
      actor,
      action: active ? 'customer_activated' : 'customer_deactivated',
      entity: 'customer',
      entityId: before.id,
      before: { active: before.active },
      after: { active },
      at,
    });
    return findCustomer(db, before.id);
  })();
}

// Abono con pago mixto (plan, Fase 6): baja el saldo y entra al cierre del día. No puede pasar lo que se debe.
// args: { id, customerId, payments: [{ method, amountCents }], cashReceivedCents }.
export function registerCreditPayment(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const customer = findCustomer(db, args.customerId);
    const previous = db.prepare('SELECT customer_id, user_id FROM credit_payments WHERE id = ?').get(id);
    if (previous) {
      // Un reintento tiene que traer los mismos métodos y montos, en cualquier orden.
      const saved = db.prepare('SELECT method, amount_cents FROM credit_payment_methods WHERE payment_id = ?').all(id);
      const asked = Array.isArray(args.payments) ? args.payments : [];
      const same =
        previous.customer_id === customer.id &&
        previous.user_id === actor.id &&
        saved.length === asked.length &&
        saved.every((p) => asked.some((a) => a?.method === p.method && a?.amountCents === p.amount_cents));
      if (!same) throw new UserError(PAYMENT_REPEATED);
      return { duplicate: true, payment: getCreditPayment(db, { id }) };
    }
    const cash = requireOpenCash(db, at);
    if (customer.balanceCents <= 0) throw new UserError(NOTHING_OWED);
    if (!Array.isArray(args.payments) || args.payments.length === 0) {
      throw new UserError('Ingresar el monto del abono.', { field: 'payments' });
    }
    const payments = checkPayments(args.payments, args.cashReceivedCents, null);
    if (payments.paid > customer.balanceCents) {
      throw new UserError(
        `El abono pasa el saldo por ${formatMoney(payments.paid - customer.balanceCents)}. Bajar el abono a ${formatMoney(customer.balanceCents)} o menos.`,
        { field: 'payments' },
      );
    }
    const number = db.prepare('SELECT coalesce(max(number), 0) + 1 FROM credit_payments').pluck().get();
    const prefix = branchPrefix(db.prepare('SELECT branch_name FROM branch_settings WHERE id = 1').pluck().get());
    const code = paymentCode(prefix, number);
    db.prepare(
      `INSERT INTO credit_payments (id, number, code, customer_id, amount_cents, balance_before_cents, cash_received_cents,
         change_cents, user_id, created_at, cash_session_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      number,
      code,
      customer.id,
      payments.paid,
      customer.balanceCents,
      payments.received,
      payments.change,
      actor.id,
      at.toISOString(),
      cash.id,
    );
    const insert = db.prepare('INSERT INTO credit_payment_methods (payment_id, method, amount_cents) VALUES (?, ?, ?)');
    for (const p of payments.list) insert.run(id, p.method, p.amountCents);
    recordAudit(db, {
      actor,
      action: 'credit_payment',
      entity: 'customer',
      entityId: customer.id,
      before: { balanceCents: customer.balanceCents },
      after: { paymentCode: code, paymentCents: payments.paid, balanceCents: customer.balanceCents - payments.paid },
      at,
    });
    return { duplicate: false, payment: getCreditPayment(db, { id }) };
  })();
}

function findPayment(db, id) {
  if (typeof id !== 'string' || id.length !== 36) throw new UserError(PAYMENT_MISSING);
  const row = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, u.full_name AS user_name, v.reason AS void_reason, v.created_at AS voided_at,
         vu.full_name AS voided_by
       FROM credit_payments p JOIN customers c ON c.id = p.customer_id JOIN users u ON u.id = p.user_id
       LEFT JOIN credit_payment_voids v ON v.payment_id = p.id LEFT JOIN users vu ON vu.id = v.user_id
       WHERE p.id = ?`,
    )
    .get(id.toLowerCase());
  if (!row) throw new UserError(PAYMENT_MISSING);
  return row;
}

export function getCreditPayment(db, args = {}) {
  const row = findPayment(db, args.id);
  return {
    id: row.id,
    code: row.code,
    customerId: row.customer_id,
    customerName: row.customer_name,
    amountCents: row.amount_cents,
    balanceBeforeCents: row.balance_before_cents,
    cashReceivedCents: row.cash_received_cents,
    changeCents: row.change_cents,
    createdAt: row.created_at,
    userName: row.user_name,
    payments: db
      .prepare('SELECT method, amount_cents FROM credit_payment_methods WHERE payment_id = ? ORDER BY id')
      .all(row.id)
      .map((p) => ({ method: p.method, amountCents: p.amount_cents })),
    void: row.void_reason === null ? null : { reason: row.void_reason, createdAt: row.voided_at, userName: row.voided_by },
  };
}

// Anula un abono registrado por error, con motivo (RD-27): el abono queda, marcado como anulado, y el saldo vuelve a subir.
export function voidCreditPayment(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const payment = findPayment(db, args.paymentId);
    const previous = db.prepare('SELECT payment_id, user_id FROM credit_payment_voids WHERE id = ?').get(id);
    if (previous) {
      if (previous.payment_id !== payment.id || previous.user_id !== actor.id) throw new UserError(VOID_REPEATED);
      return { duplicate: true, payment: getCreditPayment(db, { id: payment.id }) };
    }
    if (payment.void_reason !== null) throw new UserError(PAYMENT_ALREADY_VOIDED);
    // Anular devuelve lo abonado: queda en la caja de hoy, aunque el abono sea de otro día.
    const cash = requireOpenCash(db, at);
    const problem = reasonProblem(args.reason, 'anulación');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const cashBack = db
      .prepare("SELECT coalesce(sum(amount_cents), 0) FROM credit_payment_methods WHERE payment_id = ? AND method = 'cash'")
      .pluck()
      .get(payment.id);
    requireCashForVoid(db, cash, cashBack);
    const balance = balanceOf(db, payment.customer_id);
    db.prepare(
      'INSERT INTO credit_payment_voids (id, payment_id, reason, user_id, created_at, cash_session_id) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, payment.id, reason, actor.id, at.toISOString(), cash.id);
    recordAudit(db, {
      actor,
      action: 'credit_payment_voided',
      entity: 'customer',
      entityId: payment.customer_id,
      before: { balanceCents: balance },
      after: {
        paymentCode: payment.code,
        paymentCents: payment.amount_cents,
        voidReason: reason,
        balanceCents: balance + payment.amount_cents,
      },
      at,
    });
    return { duplicate: false, payment: getCreditPayment(db, { id: payment.id }) };
  })();
}
