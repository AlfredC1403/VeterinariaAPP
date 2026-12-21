import crypto from 'node:crypto';
import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { allocateOutput } from './fefo.js';
import { money } from './items.js';
import { checkPayments } from './payments.js';
import { balanceOf, findCustomer } from './credit.js';
import { requireCashFor, requireCashForVoid, requireOpenCash } from './cash.js';
import { getInventoryItem, insertLot, insertMovements, insertOperation, lotsOf, operationId, quantity, stockOf } from './inventory.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { localDayEnd, localDayStart } from '../renderer/js/shared/dates.js';
import { DEFAULT_TIME_ZONE, formatMoney, formatQuantityWithUnit, pluralUnit, todayLocal } from '../renderer/js/shared/format.js';
import { MAX_MONEY_CENTS } from '../renderer/js/shared/money.js';
import { MAX_QUANTITY_MILLI, QUANTITY_SCALE, QUANTITY_TOO_LARGE } from '../renderer/js/shared/quantity.js';
import { cleanText, itemKey, ZERO_PRICE } from '../renderer/js/shared/items.js';
import { lotCost } from '../renderer/js/shared/reports.js';
import { CREDIT_OVER_LIMIT, inactiveCustomerMessage, NOTHING_ON_CREDIT, overLimitMessage } from '../renderer/js/shared/credit.js';
import {
  ALREADY_VOIDED,
  baseQuantity,
  branchPrefix,
  computeSale,
  DISCOUNT_KINDS,
  FULL_RATE,
  NOTHING_TO_RETURN,
  reasonProblem,
  refundFor,
  RETURN_TOO_PRECISE,
  SALE_CHANGED,
  SALE_LINES_MAX,
  SALE_REPEATED,
  saleCode,
  SERVICE_WHOLE,
  VOID_WITH_RETURNS,
} from '../renderer/js/shared/sales.js';

const SALE_MISSING = 'No se encontró la venta. Volver a Ventas registradas.';
const SEARCH_LIMIT = 10;
const SEARCH_MAX = 80;
const LIKE_ESCAPE = /[\\%_]/g;
const RETURN_REPEATED = 'Esta devolución ya se registró con otros datos. Volver a abrir la venta para ver su estado.';
const VOID_REPEATED = 'Esta anulación ya se registró para otra venta. Volver a abrir la venta para ver su estado.';
const ONLY_SERVICES = 'Esta venta solo tiene servicios: no hay productos para devolver.';
// Condición SQL de una venta s que no está anulada, en ninguna caja.
export const NOT_VOIDED = 'NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.id)';

// El aviso de una línea lleva su número en field, "lines.1.quantityMilli", para mostrarlo junto a su campo.
function lineError(index, error) {
  if (!(error instanceof UserError)) return error;
  return new UserError(error.message, { code: error.code, field: `lines.${index}.${error.field ?? 'itemId'}` });
}

// Productos y servicios activos que se pueden vender, por nombre o código; el código exacto va primero.
// Cada producto trae su existencia, sus formas de venta y si el lote que sale primero ya venció.
export function searchSellable(db, args = {}, { now = () => new Date() } = {}) {
  const text = typeof args.search === 'string' ? args.search.trim().slice(0, SEARCH_MAX) : '';
  if (!text) return { rows: [] };
  const like = `%${itemKey(text).replace(LIKE_ESCAPE, (c) => `\\${c}`)}%`;
  const rows = db
    .prepare(
      `SELECT id, kind, code, name, price_cents FROM items
       WHERE active = 1 AND (name_key LIKE ? ESCAPE '\\' OR code_key LIKE ? ESCAPE '\\')
       ORDER BY code_key = ? DESC, name_key, id LIMIT ?`,
    )
    .all(like, like, itemKey(text), SEARCH_LIMIT);
  return { rows: rows.map((row) => sellable(db, row, now)) };
}

function sellable(db, row, now) {
  if (row.kind === 'service') {
    return { id: row.id, kind: 'service', code: row.code, name: row.name, priceCents: row.price_cents };
  }
  const item = getInventoryItem(db, { id: row.id }, { now });
  const units = db
    .prepare(
      'SELECT id, name, factor_milli, price_cents FROM item_sale_units WHERE item_id = ? AND active = 1 ORDER BY factor_milli, name_key, id',
    )
    .all(row.id)
    .map((u) => ({ id: u.id, name: u.name, factorMilli: u.factor_milli, priceCents: u.price_cents }));
  const first = item.lots[0] ?? null;
  return {
    id: item.id,
    kind: 'product',
    code: item.code,
    name: item.name,
    priceCents: item.priceCents,
    unitName: item.unitName,
    allowsFraction: item.allowsFraction,
    stockMilli: item.stockMilli,
    saleUnits: units,
    // FEFO: lo primero que sale es el lote que vence antes. Si ya venció, la pantalla avisa antes de agregar.
    expiredLot: first?.expiryStatus === 'expired' ? { expiresOn: first.expiresOn, daysLeft: first.daysLeft } : null,
  };
}

function itemRow(db, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new UserError('Seleccionar el producto o servicio de la búsqueda.', { field: 'itemId' });
  const row = db.prepare('SELECT i.*, u.name AS unit_name FROM items i LEFT JOIN units u ON u.id = i.unit_id WHERE i.id = ?').get(id);
  if (!row) throw new UserError('No se encontró ese producto o servicio. Quitar la línea y buscarlo de nuevo.', { field: 'itemId' });
  return row;
}

function checkDiscount(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || !Object.hasOwn(DISCOUNT_KINDS, value.kind)) throw new TypeError(`${field} no es un descuento`);
  if (!Number.isSafeInteger(value.value) || value.value < 1) throw new UserError('El descuento tiene que ser mayor que 0.', { field });
  if (value.kind === 'percent' && value.value > FULL_RATE) throw new UserError('El porcentaje tiene que ser 100 o menos.', { field });
  if (value.kind === 'amount' && value.value > MAX_MONEY_CENTS) {
    throw new UserError(`El descuento pasa de ${formatMoney(MAX_MONEY_CENTS)}. Escribir un monto menor.`, { field });
  }
  return { kind: value.kind, value: value.value };
}

// Revisa una línea contra el catálogo de hoy: el producto activo, su forma de venta, la cantidad y el precio.
function checkLine(db, line) {
  const row = itemRow(db, line?.itemId);
  if (!row.active) {
    throw new UserError(`${row.name} está desactivado y ya no se vende. Quitar la línea.`, { field: 'itemId' });
  }
  if (row.kind === 'service') {
    const qty = quantity(line.quantityMilli, 'quantityMilli', { allowsFraction: true });
    if (qty % QUANTITY_SCALE !== 0) throw new UserError(SERVICE_WHOLE, { field: 'quantityMilli' });
    const price = money(line.priceCents, 'priceCents', { empty: 'Ingresar el precio.', zero: ZERO_PRICE });
    return {
      item: row,
      saleUnitId: null,
      unitName: null,
      factorMilli: QUANTITY_SCALE,
      qtyMilli: qty,
      baseQtyMilli: qty,
      priceCents: price,
      suggestedPriceCents: row.price_cents,
      discount: checkDiscount(line.discount, 'discount'),
    };
  }
  let unit = { id: null, name: row.unit_name, factorMilli: QUANTITY_SCALE, priceCents: row.price_cents };
  if (line.saleUnitId !== null && line.saleUnitId !== undefined) {
    const found = Number.isSafeInteger(line.saleUnitId)
      ? db.prepare('SELECT * FROM item_sale_units WHERE id = ? AND item_id = ? AND active = 1').get(line.saleUnitId, row.id)
      : null;
    if (!found) throw new UserError(`Esa forma de vender ${row.name} ya no está disponible. Elegir otra unidad.`, { field: 'saleUnitId' });
    unit = { id: found.id, name: found.name, factorMilli: found.factor_milli, priceCents: found.price_cents };
  }
  const qty = quantity(line.quantityMilli, 'quantityMilli', { allowsFraction: row.allows_fraction === 1 });
  const base = baseQuantity(qty, unit.factorMilli);
  if (base === null) {
    throw new UserError(`La cantidad en ${pluralUnit(row.unit_name)} quedaría con más de 3 decimales. Escribir otra cantidad.`, {
      field: 'quantityMilli',
    });
  }
  if (base > BigInt(MAX_QUANTITY_MILLI)) throw new UserError(QUANTITY_TOO_LARGE, { field: 'quantityMilli' });
  // El precio de un producto lo pone la sucursal: si cambió desde que se agregó, el total de la pantalla ya no vale.
  if (line.priceCents !== unit.priceCents) {
    throw new UserError(`El precio de ${row.name} cambió. Quitar la línea y volver a agregarla.`, { field: 'itemId' });
  }
  return {
    item: row,
    saleUnitId: unit.id,
    unitName: unit.name,
    factorMilli: unit.factorMilli,
    qtyMilli: qty,
    baseQtyMilli: Number(base),
    priceCents: unit.priceCents,
    suggestedPriceCents: null,
    discount: checkDiscount(line.discount, 'discount'),
  };
}

// Costo de lo que salió: cada lote aporta cantidad × costo / factor, redondeado al centavo.
function costOf(db, moves) {
  const lot = db.prepare('SELECT unit_cost_cents, cost_factor_milli FROM lots WHERE id = ?');
  return moves.reduce((sum, m) => {
    const { unit_cost_cents: cost, cost_factor_milli: factor } = lot.get(m.lotId);
    return sum + lotCost(-m.qtyMilli, cost, factor);
  }, 0);
}

// Rebaja una línea de producto: primero vence, primero sale. Lo que no alcanza entra antes como venta sin existencia,
// con un movimiento propio y su registro en la auditoría (plan, Fase 5).
function takeStock(db, actor, { line, lineId, sale, at }) {
  const createdAt = at.toISOString();
  const lots = lotsOf(db, line.item.id);
  const available = lots.reduce((sum, l) => sum + Math.max(l.stock, 0), 0);
  const shortfall = line.baseQtyMilli - available;
  if (shortfall > 0) {
    const stockBefore = stockOf(db, line.item.id);
    const lotId = insertLot(db, {
      itemId: line.item.id,
      expiresOn: null,
      unitCostCents: line.item.cost_cents,
      costFactorMilli: QUANTITY_SCALE,
      createdAt,
    });
    const id = crypto.randomUUID();
    insertOperation(db, { id, itemId: line.item.id, kind: 'unregistered_stock', referenceId: lineId, userId: actor.id, createdAt });
    insertMovements(db, { operationId: id, itemId: line.item.id, moves: [{ lotId, qtyMilli: shortfall }], at: createdAt });
    recordAudit(db, {
      actor,
      action: 'sale_without_stock',
      entity: 'product',
      entityId: line.item.id,
      before: { stockMilli: stockBefore, productUnitName: line.item.unit_name },
      after: { saleCode: sale.code, quantityMilli: shortfall, productUnitName: line.item.unit_name, stockMilli: stockBefore + shortfall },
      at,
    });
  }
  const result = allocateOutput(lotsOf(db, line.item.id), line.baseQtyMilli);
  const moves = result.allocations.map((a) => ({ lotId: a.lotId, qtyMilli: -a.quantity }));
  const id = crypto.randomUUID();
  insertOperation(db, { id, itemId: line.item.id, kind: 'sale', referenceId: lineId, userId: actor.id, createdAt });
  insertMovements(db, { operationId: id, itemId: line.item.id, moves, at: createdAt });
  return costOf(db, moves);
}

// Venta a crédito: lo que no se pagó queda a cuenta del cliente. Pasar el límite se permite solo si quien vende lo
// aceptó en la pantalla (plan, Fase 6); sin aceptarlo, el aviso vuelve con el código CREDIT_OVER_LIMIT.
function checkCredit(db, credit, payments, total) {
  if (credit === null) return null;
  const customer = findCustomer(db, credit.customerId, 'customerId');
  if (!customer.active) {
    throw new UserError(inactiveCustomerMessage(customer.name), { field: 'customerId' });
  }
  const creditCents = total - payments.paid;
  if (creditCents === 0) {
    throw new UserError(NOTHING_ON_CREDIT, { field: 'payments' });
  }
  const balance = customer.balanceCents;
  const overLimit = balance + creditCents > customer.creditLimitCents;
  if (overLimit && credit.overLimitAccepted !== true) {
    throw new UserError(
      overLimitMessage({ name: customer.name, balanceCents: balance, creditCents, limitCents: customer.creditLimitCents }),
      {
        code: CREDIT_OVER_LIMIT,
        field: 'customerId',
      },
    );
  }
  return { customer, creditCents, paidCents: payments.paid, balance, overLimit };
}

// Sin crédito llega como null, undefined o false; si no, es { customerId, overLimitAccepted }.
function creditArgs(value) {
  if (value === null || value === undefined || value === false) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('credit tiene que ser un objeto o null');
  return value;
}

function salePrefix(db) {
  return branchPrefix(db.prepare('SELECT branch_name FROM branch_settings WHERE id = 1').pluck().get());
}

// Venta completa en una sola transacción (RD-29): líneas, pagos, rebaja del inventario y auditoría, o nada.
// args: { id, lines: [{ itemId, saleUnitId, quantityMilli, priceCents, discount }], totalDiscount, payments, cashReceivedCents }.
export function registerSale(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const previous = db.prepare('SELECT user_id FROM sales WHERE id = ?').get(id);
    if (previous) {
      const saved = db.prepare('SELECT item_id, qty_milli FROM sale_lines WHERE sale_id = ? ORDER BY position').all(id);
      const savedCustomer = db.prepare('SELECT customer_id FROM sale_credits WHERE sale_id = ?').pluck().get(id) ?? null;
      const askedCustomer = args.credit ? (args.credit.customerId ?? null) : null;
      const same =
        previous.user_id === actor.id &&
        savedCustomer === askedCustomer &&
        Array.isArray(args.lines) &&
        saved.length === args.lines.length &&
        saved.every((l, i) => l.item_id === args.lines[i]?.itemId && l.qty_milli === args.lines[i]?.quantityMilli);
      if (!same) throw new UserError(SALE_REPEATED);
      return { duplicate: true, sale: getSale(db, { id }) };
    }
    const cash = requireOpenCash(db, at);
    if (!Array.isArray(args.lines) || args.lines.length === 0) throw new UserError('Agregar al menos un producto o servicio a la venta.');
    if (args.lines.length > SALE_LINES_MAX) {
      throw new UserError(`Una venta admite hasta ${SALE_LINES_MAX} líneas. Cobrar estas y registrar el resto en otra venta.`);
    }
    const lines = args.lines.map((line, index) => {
      try {
        return checkLine(db, line ?? {});
      } catch (error) {
        throw lineError(index, error);
      }
    });
    const totalDiscount = checkDiscount(args.totalDiscount, 'totalDiscount');
    const sums = computeSale(
      lines.map((l) => ({ priceCents: l.priceCents, qtyMilli: l.qtyMilli, discount: l.discount })),
      totalDiscount,
    );
    if (sums.problem) {
      throw new UserError(sums.problem, { field: sums.index === null ? 'totalDiscount' : `lines.${sums.index}.${sums.field}` });
    }
    const credit = creditArgs(args.credit);
    const payments = checkPayments(args.payments, args.cashReceivedCents, sums.total, { partial: credit !== null });
    const onCredit = checkCredit(db, credit, payments, sums.total);
    const number = db.prepare('SELECT coalesce(max(number), 0) + 1 FROM sales').pluck().get();
    const sale = { id, number, code: saleCode(salePrefix(db), number) };
    const createdAt = at.toISOString();
    db.prepare(
      `INSERT INTO sales (id, number, code, subtotal_cents, lines_discount_cents, total_discount_rate, total_discount_cents,
         total_cents, cash_received_cents, change_cents, user_id, created_at, cash_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      number,
      sale.code,
      sums.subtotal,
      sums.linesDiscount,
      totalDiscount?.kind === 'percent' ? totalDiscount.value : null,
      sums.totalDiscount,
      sums.total,
      payments.received,
      payments.change,
      actor.id,
      createdAt,
      cash.id,
    );
    const insertLine = db.prepare(
      `INSERT INTO sale_lines (id, sale_id, position, item_id, item_kind, item_name, sale_unit_id, unit_name, factor_milli,
         qty_milli, base_qty_milli, unit_price_cents, suggested_price_cents, gross_cents, discount_rate, discount_cents,
         total_discount_share_cents, net_cents, cost_cents)
       VALUES (@id, @saleId, @position, @itemId, @kind, @name, @saleUnitId, @unitName, @factorMilli, @qtyMilli, @baseQtyMilli,
         @priceCents, @suggestedPriceCents, @gross, @discountRate, @discount, @share, @net, @cost)`,
    );
    for (const [position, line] of lines.entries()) {
      const lineId = crypto.randomUUID();
      const cost = line.item.kind === 'product' ? takeStock(db, actor, { line, lineId, sale, at }) : null;
      const s = sums.lines[position];
      insertLine.run({
        id: lineId,
        saleId: id,
        position,
        itemId: line.item.id,
        kind: line.item.kind,
        name: line.item.name,
        saleUnitId: line.saleUnitId,
        unitName: line.unitName,
        factorMilli: line.factorMilli,
        qtyMilli: line.qtyMilli,
        baseQtyMilli: line.baseQtyMilli,
        priceCents: line.priceCents,
        suggestedPriceCents: line.suggestedPriceCents,
        gross: s.gross,
        discountRate: line.discount?.kind === 'percent' ? line.discount.value : null,
        discount: s.discount,
        share: s.share,
        net: s.net,
        cost,
      });
      if (line.suggestedPriceCents !== null && line.priceCents !== line.suggestedPriceCents) {
        recordAudit(db, {
          actor,
          action: 'sale_price_changed',
          entity: 'service',
          entityId: line.item.id,
          after: { saleCode: sale.code, suggestedPriceCents: line.suggestedPriceCents, chargedPriceCents: line.priceCents },
          at,
        });
      }
    }
    const insertPayment = db.prepare('INSERT INTO sale_payments (sale_id, method, amount_cents) VALUES (?, ?, ?)');
    for (const p of payments.list) insertPayment.run(id, p.method, p.amountCents);
    if (onCredit) {
      const { customer, creditCents, balance } = onCredit;
      db.prepare(
        `INSERT INTO sale_credits (sale_id, customer_id, credit_cents, balance_before_cents, credit_limit_cents, over_limit)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, customer.id, creditCents, balance, customer.creditLimitCents, onCredit.overLimit ? 1 : 0);
      recordAudit(db, {
        actor,
        action: 'credit_sale',
        entity: 'customer',
        entityId: customer.id,
        before: { balanceCents: balance },
        after: {
          saleCode: sale.code,
          totalCents: sums.total,
          paidCents: onCredit.paidCents,
          creditCents,
          balanceCents: balance + creditCents,
          saleLimitCents: customer.creditLimitCents,
          overLimit: onCredit.overLimit,
        },
        at,
      });
    }
    if (sums.linesDiscount > 0 || sums.totalDiscount > 0) {
      recordAudit(db, {
        actor,
        action: 'sale_discount',
        entity: 'sale',
        entityId: id,
        after: {
          saleCode: sale.code,
          lineDiscounts: lines
            .map((l, i) => ({
              itemName: l.item.name,
              cents: sums.lines[i].discount,
              rate: l.discount?.kind === 'percent' ? l.discount.value : null,
            }))
            .filter((d) => d.cents > 0),
          totalDiscountCents: sums.totalDiscount,
          totalDiscountRate: totalDiscount?.kind === 'percent' ? totalDiscount.value : null,
          totalCents: sums.total,
        },
        at,
      });
    }
    return { duplicate: false, sale: getSale(db, { id }) };
  })();
}

function findSale(db, id) {
  if (typeof id !== 'string' || id.length !== 36) throw new UserError(SALE_MISSING);
  const row = db
    .prepare(
      `SELECT s.*, u.full_name AS user_name, v.reason AS void_reason, v.created_at AS voided_at, vu.full_name AS voided_by
       FROM sales s JOIN users u ON u.id = s.user_id
       LEFT JOIN sale_voids v ON v.sale_id = s.id LEFT JOIN users vu ON vu.id = v.user_id
       WHERE s.id = ?`,
    )
    .get(id.toLowerCase());
  if (!row) throw new UserError(SALE_MISSING);
  return row;
}

// Cuánto se devolvió de cada línea de una venta, en la unidad en que se vendió.
function returnedByLine(db, saleId) {
  const rows = db
    .prepare(
      `SELECT rl.sale_line_id, sum(rl.qty_milli) AS qty, sum(rl.refund_cents) AS refund
       FROM sale_return_lines rl JOIN sale_lines l ON l.id = rl.sale_line_id WHERE l.sale_id = ? GROUP BY rl.sale_line_id`,
    )
    .all(saleId);
  return new Map(rows.map((r) => [r.sale_line_id, { qty: r.qty, refund: r.refund }]));
}

const statusOf = (row, refunded) => (row.void_reason !== null ? 'voided' : refunded > 0 || row.has_returns ? 'returned' : 'active');

// Una venta con sus líneas, pagos, anulación y devoluciones, y lo que todavía se puede devolver de cada línea.
export function getSale(db, args = {}) {
  const row = findSale(db, args.id);
  const returned = returnedByLine(db, row.id);
  const lines = db
    .prepare('SELECT l.*, i.allows_fraction FROM sale_lines l JOIN items i ON i.id = l.item_id WHERE l.sale_id = ? ORDER BY l.position')
    .all(row.id)
    .map((l) => {
      const done = returned.get(l.id)?.qty ?? 0;
      return {
        id: l.id,
        itemId: l.item_id,
        kind: l.item_kind,
        name: l.item_name,
        unitName: l.unit_name,
        factorMilli: l.factor_milli,
        allowsFraction: l.allows_fraction === 1,
        qtyMilli: l.qty_milli,
        baseQtyMilli: l.base_qty_milli,
        priceCents: l.unit_price_cents,
        suggestedPriceCents: l.suggested_price_cents,
        grossCents: l.gross_cents,
        discountRate: l.discount_rate,
        discountCents: l.discount_cents,
        totalDiscountShareCents: l.total_discount_share_cents,
        netCents: l.net_cents,
        returnedQtyMilli: done,
        returnableQtyMilli: l.item_kind === 'product' && row.void_reason === null ? l.qty_milli - done : 0,
      };
    });
  const returns = db
    .prepare(
      `SELECT r.*, u.full_name AS user_name FROM sale_returns r JOIN users u ON u.id = r.user_id
       WHERE r.sale_id = ? ORDER BY r.created_at, r.rowid`,
    )
    .all(row.id);
  const returnLines = db.prepare(
    `SELECT rl.qty_milli, rl.refund_cents, l.item_name, l.unit_name FROM sale_return_lines rl
     JOIN sale_lines l ON l.id = rl.sale_line_id WHERE rl.return_id = ? ORDER BY l.position`,
  );
  const refunded = returns.reduce((sum, r) => sum + r.refund_cents, 0);
  const credit = db
    .prepare(
      `SELECT sc.*, c.name AS customer_name,
         (SELECT coalesce(sum(rc.credit_cents), 0) FROM sale_return_credits rc JOIN sale_returns r ON r.id = rc.return_id
          WHERE r.sale_id = sc.sale_id) AS returned
       FROM sale_credits sc JOIN customers c ON c.id = sc.customer_id WHERE sc.sale_id = ?`,
    )
    .get(row.id);
  const returnCredit = db.prepare('SELECT credit_cents FROM sale_return_credits WHERE return_id = ?').pluck();
  return {
    id: row.id,
    code: row.code,
    createdAt: row.created_at,
    userName: row.user_name,
    subtotalCents: row.subtotal_cents,
    linesDiscountCents: row.lines_discount_cents,
    totalDiscountRate: row.total_discount_rate,
    totalDiscountCents: row.total_discount_cents,
    totalCents: row.total_cents,
    cashReceivedCents: row.cash_received_cents,
    changeCents: row.change_cents,
    refundedCents: refunded,
    status: statusOf({ ...row, has_returns: returns.length > 0 }, refunded),
    lines,
    payments: db
      .prepare('SELECT method, amount_cents FROM sale_payments WHERE sale_id = ? ORDER BY id')
      .all(row.id)
      .map((p) => ({ method: p.method, amountCents: p.amount_cents })),
    // creditCents es lo que quedó a crédito al vender; returnedCreditCents, lo que ya bajaron las devoluciones, y
    // balanceCents, el saldo de hoy del cliente: una devolución baja a lo sumo lo que queda de la venta y ese saldo.
    credit: credit
      ? {
          customerId: credit.customer_id,
          customerName: credit.customer_name,
          creditCents: credit.credit_cents,
          returnedCreditCents: credit.returned,
          balanceCents: balanceOf(db, credit.customer_id),
          overLimit: credit.over_limit === 1,
        }
      : null,
    void: row.void_reason === null ? null : { reason: row.void_reason, createdAt: row.voided_at, userName: row.voided_by },
    returns: returns.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      userName: r.user_name,
      reason: r.reason,
      refundCents: r.refund_cents,
      creditCents: returnCredit.get(r.id) ?? 0,
      lines: returnLines
        .all(r.id)
        .map((l) => ({ name: l.item_name, unitName: l.unit_name, qtyMilli: l.qty_milli, refundCents: l.refund_cents })),
    })),
    returnable: lines.some((l) => l.returnableQtyMilli > 0),
    voidable: row.void_reason === null && returns.length === 0,
  };
}

function dayRange(value, field) {
  if (value === null || value === undefined || value === '') return null;
  const from = typeof value === 'string' ? localDayStart(value) : null;
  if (!from) throw new UserError('Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.', { field });
  return { from: from.toISOString(), to: localDayEnd(value).toISOString() };
}

// Ventas registradas: búsqueda por número y filtro por fecha local (RD-36), de la más reciente a la más antigua (RD-18).
// totals suma lo vendido en lo que muestra el filtro, sin las anuladas y restando lo devuelto.
export function listSales(db, args = {}) {
  const where = ['1'];
  const params = [];
  const range = dayRange(args.date, 'date');
  const text = typeof args.search === 'string' ? args.search.trim().slice(0, 20) : '';
  if (text) {
    // "12" busca la venta 12 de cualquier sucursal; "P-12" o "p12", solo la de la sucursal P. "1.5" no es un número.
    const number = /^(?:([a-z])-?)?(\d+)$/i.exec(text);
    const digits = number ? number[2].replace(/^0+/, '') : '';
    const prefix = number?.[1] ? ' AND substr(lower(s.code), 1, 1) = ?' : '';
    where.push(`(lower(s.code) LIKE ? ESCAPE '\\'${digits ? ` OR (s.number = ?${prefix})` : ''})`);
    params.push(`%${text.toLowerCase().replace(LIKE_ESCAPE, (c) => `\\${c}`)}%`);
    if (digits) params.push(Number(digits.slice(0, 15)));
    if (digits && prefix) params.push(number[1].toLowerCase());
  }
  // Las devoluciones restan el día en que se hicieron, como en Inicio, no el día de la venta.
  const searchWhere = where.join(' AND ');
  const searchParams = [...params];
  const refunded = db
    .prepare(
      `SELECT coalesce(sum(r.refund_cents), 0) FROM sale_returns r JOIN sales s ON s.id = r.sale_id
       WHERE ${searchWhere}${range ? ' AND r.created_at >= ? AND r.created_at < ?' : ''}`,
    )
    .pluck()
    .get(...searchParams, ...(range ? [range.from, range.to] : []));
  if (range) {
    where.push('s.created_at >= ? AND s.created_at < ?');
    params.push(range.from, range.to);
  }
  const from = `FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN sale_voids v ON v.sale_id = s.id
    LEFT JOIN sale_credits sc ON sc.sale_id = s.id LEFT JOIN customers c ON c.id = sc.customer_id
    LEFT JOIN (SELECT sale_id, sum(refund_cents) AS refund, count(*) AS n FROM sale_returns GROUP BY sale_id) r ON r.sale_id = s.id
    WHERE ${where.join(' AND ')}`;
  // Los totales solo unen sale_voids: el WHERE usa solo s y las demás uniones son de 1 a 1, no cambian el conteo.
  const totals = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(CASE WHEN v.id IS NULL THEN 1 END), 0) AS active,
         coalesce(sum(CASE WHEN v.id IS NULL THEN s.total_cents END), 0) AS sold
       FROM sales s LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE ${where.join(' AND ')}`,
    )
    .get(...params);
  const info = pageInfo({ total: totals.count, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT s.id, s.code, s.created_at, s.total_cents, u.full_name AS user_name, v.reason AS void_reason,
         coalesce(r.refund, 0) AS refund, coalesce(r.n, 0) AS returns, sc.credit_cents, c.name AS customer_name ${from}
       ORDER BY s.created_at DESC, s.number DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, info.pageSize, info.offset);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      code: r.code,
      createdAt: r.created_at,
      userName: r.user_name,
      totalCents: r.total_cents,
      refundedCents: r.refund,
      creditCents: r.credit_cents ?? 0,
      customerName: r.customer_name,
      status: statusOf({ void_reason: r.void_reason, has_returns: r.returns > 0 }, r.refund),
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
    totals: { activeCount: totals.active, soldCents: totals.sold - refunded },
  };
}

// Lo vendido hoy para Inicio: ventas no anuladas de hoy menos lo devuelto hoy, de cualquier venta (el día de la devolución).
export function salesSummary(db, _args = {}, { now = () => new Date() } = {}) {
  const today = todayLocal(DEFAULT_TIME_ZONE, now());
  const range = dayRange(today, 'date');
  const sales = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(s.total_cents), 0) AS total FROM sales s
       WHERE s.created_at >= ? AND s.created_at < ? AND ${NOT_VOIDED}`,
    )
    .get(range.from, range.to);
  const refunded = db
    .prepare('SELECT coalesce(sum(refund_cents), 0) FROM sale_returns WHERE created_at >= ? AND created_at < ?')
    .pluck()
    .get(range.from, range.to);
  return { date: today, count: sales.count, soldCents: sales.total - refunded, refundedCents: refunded };
}

function lineOperation(db, lineId, kind = 'sale') {
  return db.prepare('SELECT id FROM inventory_operations WHERE kind = ? AND reference_id = ?').pluck().get(kind, lineId);
}

// Agrega los movimientos contrarios de una operación, en los mismos lotes.
function reverseOperation(db, actor, { target, itemId, reason, createdAt }) {
  const moves = db
    .prepare('SELECT lot_id, qty_milli FROM inventory_movements WHERE operation_id = ? ORDER BY id')
    .all(target)
    .map((m) => ({ lotId: m.lot_id, qtyMilli: -m.qty_milli }));
  const id = crypto.randomUUID();
  insertOperation(db, { id, itemId, kind: 'void', note: reason, voidsOperationId: target, userId: actor.id, createdAt });
  insertMovements(db, { operationId: id, itemId, moves, at: createdAt });
}

// Anula una venta con su motivo (RD-27): lo vendido vuelve a los lotes de los que salió y lo que entró como venta sin
// existencia se quita, para que el inventario quede como antes. La venta queda, marcada como anulada. Una venta con
// devolución ya no se anula.
export function voidSale(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const sale = findSale(db, args.saleId);
    const previous = db.prepare('SELECT sale_id, user_id FROM sale_voids WHERE id = ?').get(id);
    if (previous) {
      if (previous.sale_id !== sale.id || previous.user_id !== actor.id) throw new UserError(VOID_REPEATED);
      return { duplicate: true, sale: getSale(db, { id: sale.id }) };
    }
    if (sale.void_reason !== null) throw new UserError(ALREADY_VOIDED, { code: SALE_CHANGED });
    // Anular devuelve lo cobrado: queda en la caja de hoy, aunque la venta sea de otro día.
    const cash = requireOpenCash(db, at);
    if (db.prepare('SELECT 1 FROM sale_returns WHERE sale_id = ?').get(sale.id))
      throw new UserError(VOID_WITH_RETURNS, { code: SALE_CHANGED });
    const problem = reasonProblem(args.reason, 'anulación');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const cashBack = db
      .prepare("SELECT coalesce(sum(amount_cents), 0) FROM sale_payments WHERE sale_id = ? AND method = 'cash'")
      .pluck()
      .get(sale.id);
    // En la misma caja también: lo cobrado ya pudo salir en una salida para gastos.
    requireCashForVoid(db, cash, cashBack);
    const createdAt = at.toISOString();
    // Anular una venta a crédito baja el saldo del cliente en lo que quedó debiendo de ella (plan, Fase 6).
    const credit = db.prepare('SELECT customer_id, credit_cents FROM sale_credits WHERE sale_id = ?').get(sale.id);
    const customer = credit ? findCustomer(db, credit.customer_id) : null;
    const voidedCredit = customer
      ? { customerName: customer.name, creditCents: credit.credit_cents, balanceCents: customer.balanceCents - credit.credit_cents }
      : {};
    const lines = db
      .prepare("SELECT id, item_id FROM sale_lines WHERE sale_id = ? AND item_kind = 'product' ORDER BY position")
      .all(sale.id);
    for (const line of lines) {
      const values = { itemId: line.item_id, reason, createdAt };
      reverseOperation(db, actor, { target: lineOperation(db, line.id), ...values });
      // Lo vendido ya volvió a su lote, así que quitar lo que entró sin existencia no deja nada en negativo.
      const unregistered = lineOperation(db, line.id, 'unregistered_stock');
      if (unregistered) reverseOperation(db, actor, { target: unregistered, ...values });
    }
    db.prepare('INSERT INTO sale_voids (id, sale_id, reason, user_id, created_at, cash_session_id) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      sale.id,
      reason,
      actor.id,
      createdAt,
      cash.id,
    );
    recordAudit(db, {
      actor,
      action: 'sale_voided',
      entity: 'sale',
      entityId: sale.id,
      before: customer ? { balanceCents: customer.balanceCents } : null,
      after: { saleCode: sale.code, totalCents: sale.total_cents, voidReason: reason, ...voidedCredit },
      at,
    });
    return { duplicate: false, sale: getSale(db, { id: sale.id }) };
  })();
}

// Lotes a los que vuelve lo devuelto de una línea: los mismos de los que salió, empezando por el último que tocó, sin
// pasar de lo que salió de cada uno menos lo que ya volvió.
function returnMoves(db, lineId, baseQty) {
  const target = lineOperation(db, lineId);
  const taken = db.prepare('SELECT lot_id, -qty_milli AS qty FROM inventory_movements WHERE operation_id = ? ORDER BY id DESC').all(target);
  const back = new Map(
    db
      .prepare(
        `SELECT m.lot_id, sum(m.qty_milli) AS qty FROM inventory_movements m
         JOIN inventory_operations o ON o.id = m.operation_id
         JOIN sale_return_lines rl ON rl.id = o.reference_id
         WHERE o.kind = 'return' AND rl.sale_line_id = ? GROUP BY m.lot_id`,
      )
      .all(lineId)
      .map((r) => [r.lot_id, r.qty]),
  );
  const moves = [];
  let left = baseQty;
  for (const t of taken) {
    if (left === 0) break;
    const room = t.qty - (back.get(t.lot_id) ?? 0);
    if (room <= 0) continue;
    const put = Math.min(room, left);
    moves.push({ lotId: t.lot_id, qtyMilli: put });
    back.set(t.lot_id, (back.get(t.lot_id) ?? 0) + put);
    left -= put;
  }
  return moves;
}

// Devolución parcial con motivo: los productos vuelven al inventario y el monto, con su parte del descuento al total,
// sale de la caja del día. args: { id, saleId, reason, lines: [{ saleLineId, quantityMilli }] }.
export function registerReturn(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const sale = findSale(db, args.saleId);
    const previous = db.prepare('SELECT sale_id, user_id FROM sale_returns WHERE id = ?').get(id);
    if (previous) {
      const saved = db.prepare('SELECT sale_line_id, qty_milli FROM sale_return_lines WHERE return_id = ?').all(id);
      const asked = Array.isArray(args.lines) ? args.lines : [];
      const same =
        previous.sale_id === sale.id &&
        previous.user_id === actor.id &&
        saved.length === asked.length &&
        saved.every((l) => asked.some((a) => a?.saleLineId === l.sale_line_id && a?.quantityMilli === l.qty_milli));
      if (!same) throw new UserError(RETURN_REPEATED);
      return { duplicate: true, sale: getSale(db, { id: sale.id }) };
    }
    if (sale.void_reason !== null) throw new UserError('Esta venta está anulada: ya no tiene nada que devolver.', { code: SALE_CHANGED });
    const cash = requireOpenCash(db, at);
    const returned = returnedByLine(db, sale.id);
    const products = db.prepare("SELECT id, qty_milli FROM sale_lines WHERE sale_id = ? AND item_kind = 'product'").all(sale.id);
    if (products.length === 0) throw new UserError(ONLY_SERVICES);
    if (!products.some((l) => l.qty_milli > (returned.get(l.id)?.qty ?? 0))) throw new UserError(NOTHING_TO_RETURN, { code: SALE_CHANGED });
    if (!Array.isArray(args.lines) || args.lines.length === 0)
      throw new UserError('Marcar al menos un producto para devolver.', { field: 'lines' });
    const seen = new Set();
    const lines = args.lines.map((item, index) => {
      const field = `lines.${index}.quantityMilli`;
      const line = db
        .prepare('SELECT l.*, i.allows_fraction FROM sale_lines l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.sale_id = ?')
        .get(item?.saleLineId ?? '', sale.id);
      if (!line || seen.has(line.id)) throw new TypeError('Línea de devolución no válida');
      seen.add(line.id);
      if (line.item_kind !== 'product') throw new UserError('Un servicio no se devuelve. Quitar la línea de la devolución.', { field });
      const done = returned.get(line.id)?.qty ?? 0;
      const left = line.qty_milli - done;
      if (left <= 0) throw new UserError(`De ${line.item_name} ya se devolvió todo lo vendido.`, { field });
      // Como en la venta: la cantidad va en la unidad vendida y respeta si el producto admite fracción.
      quantity(item.quantityMilli, field, { allowsFraction: line.allows_fraction === 1 });
      if (item.quantityMilli > left)
        throw new UserError(`De ${line.item_name} se pueden devolver hasta ${formatQuantityWithUnit(left, line.unit_name)}.`, { field });
      const base = baseQuantity(item.quantityMilli, line.factor_milli);
      if (base === null) throw new UserError(RETURN_TOO_PRECISE, { field });
      return {
        line,
        qty: item.quantityMilli,
        base: Number(base),
        refund: refundFor({ net: line.net_cents, qtySold: line.qty_milli, done, qty: item.quantityMilli }),
      };
    });
    const problem = reasonProblem(args.reason, 'devolución');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const createdAt = at.toISOString();
    const refund = lines.reduce((sum, l) => sum + l.refund, 0);
    // En una venta a crédito, lo devuelto baja primero lo que quedó debiendo de esa venta; el resto sale de la caja.
    // Si el cliente ya abonó, solo baja lo que todavía debe: lo abonado vuelve en efectivo y el saldo no queda a favor.
    const credit = db
      .prepare(
        `SELECT sc.customer_id, sc.credit_cents - coalesce((SELECT sum(rc.credit_cents) FROM sale_return_credits rc
           JOIN sale_returns r ON r.id = rc.return_id WHERE r.sale_id = sc.sale_id), 0) AS open
         FROM sale_credits sc WHERE sc.sale_id = ?`,
      )
      .get(sale.id);
    const customer = credit ? findCustomer(db, credit.customer_id) : null;
    const creditPart = customer ? Math.max(0, Math.min(refund, credit.open, customer.balanceCents)) : 0;
    requireCashFor(
      db,
      cash,
      refund - creditPart,
      (available) =>
        `La devolución entrega ${formatMoney(refund - creditPart)} en efectivo y pasa el efectivo que debería haber en la caja (${available}). Revisar las cantidades o devolver cuando haya ese efectivo.`,
      { field: 'lines' },
    );
    db.prepare(
      'INSERT INTO sale_returns (id, sale_id, reason, refund_cents, user_id, created_at, cash_session_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, sale.id, reason, refund, actor.id, createdAt, cash.id);
    if (creditPart > 0) {
      db.prepare('INSERT INTO sale_return_credits (return_id, customer_id, credit_cents) VALUES (?, ?, ?)').run(
        id,
        credit.customer_id,
        creditPart,
      );
    }
    const insertLine = db.prepare(
      'INSERT INTO sale_return_lines (id, return_id, sale_line_id, qty_milli, base_qty_milli, refund_cents) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const l of lines) {
      const lineId = crypto.randomUUID();
      const moves = returnMoves(db, l.line.id, l.base);
      insertLine.run(lineId, id, l.line.id, l.qty, l.base, l.refund);
      const opId = crypto.randomUUID();
      insertOperation(db, { id: opId, itemId: l.line.item_id, kind: 'return', referenceId: lineId, userId: actor.id, createdAt });
      insertMovements(db, { operationId: opId, itemId: l.line.item_id, moves, at: createdAt });
    }
    recordAudit(db, {
      actor,
      action: 'sale_returned',
      entity: 'sale',
      entityId: sale.id,
      before: creditPart > 0 ? { balanceCents: customer.balanceCents } : null,
      after: {
        saleCode: sale.code,
        returnedLines: lines.map((l) => ({ itemName: l.line.item_name, qtyMilli: l.qty, unitName: l.line.unit_name })),
        refundCents: refund,
        returnReason: reason,
        ...(creditPart > 0
          ? { customerName: customer.name, creditCents: creditPart, balanceCents: customer.balanceCents - creditPart }
          : {}),
      },
      at,
    });
    return { duplicate: false, sale: getSale(db, { id: sale.id }) };
  })();
}
