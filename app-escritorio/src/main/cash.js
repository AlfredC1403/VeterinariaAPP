import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { money } from './items.js';
import { operationId } from './inventory.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { DEFAULT_TIME_ZONE, formatMoney, todayLocal } from '../renderer/js/shared/format.js';
import { cleanText } from '../renderer/js/shared/items.js';
import { METHOD_ORDER, reasonProblem } from '../renderer/js/shared/sales.js';
import {
  CASH_CLOCK_BEHIND,
  CASH_DAY_CLOSED,
  CASH_DAY_CLOSED_MESSAGE,
  CASH_NOT_OPEN,
  CASH_NOT_OPEN_MESSAGE,
  CASH_STALE,
  clockBehindMessage,
  expectedCash,
  noteProblem,
  staleCashMessage,
} from '../renderer/js/shared/cash.js';

const SESSION_MISSING = 'No se encontró la caja. Volver a Caja.';
const WITHDRAWAL_MISSING = 'No se encontró la salida. Volver a Caja.';
const ALREADY_OPEN = 'La caja de hoy ya está abierta.';
const REPEATED = 'Esta operación de caja ya se registró con otros datos. Volver a abrir Caja para ver su estado.';
const ONLY_TODAY = 'Solo se puede reabrir la caja de hoy. Lo que faltó de otro día se registra en la caja de hoy.';
const CLOSED_AGAIN = 'La caja de hoy ya está cerrada. Para corregir el cierre, reabrirlo en Caja.';
const NOTHING_TO_CLOSE = 'No hay una caja abierta para cerrar. La caja se abre en Caja.';
const NOT_CLOSED = 'Esta caja no está cerrada: no hay cierre que reabrir.';
const WITHDRAWAL_VOIDED = 'Esta salida ya está anulada.';
const WITHDRAWAL_CLOSED = 'La caja de esta salida ya se cerró. Una salida solo se anula con su caja abierta.';

const zeroMethods = () => Object.fromEntries(METHOD_ORDER.map((m) => [m, 0]));
const today = (now) => todayLocal(DEFAULT_TIME_ZONE, now);
const fixedFund = (db) => db.prepare('SELECT fixed_fund_cents FROM branch_settings WHERE id = 1').pluck().get();

// Cierre vigente de cada caja: el último, si no se reabrió. Sin él, la caja está abierta.
function activeClosing(db, sessionId) {
  return (
    db
      .prepare(
        `SELECT c.* FROM cash_closings c WHERE c.session_id = ?
           AND NOT EXISTS (SELECT 1 FROM cash_reopenings r WHERE r.closing_id = c.id)`,
      )
      .get(sessionId) ?? null
  );
}

function latestSession(db) {
  return db.prepare('SELECT * FROM cash_sessions ORDER BY business_date DESC LIMIT 1').get() ?? null;
}

function findSession(db, id) {
  const row =
    typeof id === 'string' && id.length === 36 ? db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id.toLowerCase()) : null;
  if (!row) throw new UserError(SESSION_MISSING);
  return row;
}

// Estado de la caja para hoy: none (hay que abrirla), open, stale (sigue abierta la de otro día), closed (la de hoy
// ya se cerró) o clock (la última caja es de una fecha posterior a hoy). session es la última caja, abierta o cerrada.
export function cashState(db, now) {
  const date = today(now);
  const session = latestSession(db);
  if (!session) return { today: date, state: 'none', session: null };
  // Sin esto, con el reloj atrasado se abriría una caja que nunca queda como la última.
  if (date < session.business_date) return { today: date, state: 'clock', session };
  const closed = activeClosing(db, session.id) !== null;
  if (!closed) return { today: date, state: session.business_date === date ? 'open' : 'stale', session };
  return { today: date, state: session.business_date === date ? 'closed' : 'none', session };
}

// Error de cashState cuando no hay caja de hoy abierta. code le dice a la pantalla qué ofrecer.
function stateError({ today: date, state, session }) {
  if (state === 'clock') return new UserError(clockBehindMessage(date, session.business_date), { code: CASH_CLOCK_BEHIND });
  if (state === 'stale') return new UserError(staleCashMessage(session.business_date), { code: CASH_STALE });
  if (state === 'closed') return new UserError(CASH_DAY_CLOSED_MESSAGE, { code: CASH_DAY_CLOSED });
  return new UserError(CASH_NOT_OPEN_MESSAGE, { code: CASH_NOT_OPEN });
}

// La caja abierta de hoy, para una operación que mueve dinero.
export function requireOpenCash(db, now) {
  const current = cashState(db, now);
  if (current.state !== 'open') throw stateError(current);
  return current.session;
}

// Lo que sale en efectivo no puede dejar la gaveta por debajo de 0. message recibe lo que debería haber.
export function requireCashFor(db, session, cents, message, { field = null } = {}) {
  const available = summarizeSession(db, session).expectedCashCents;
  if (cents > available) throw new UserError(message(formatMoney(Math.max(0, available))), { field });
}

export function requireCashForVoid(db, session, cents) {
  requireCashFor(
    db,
    session,
    cents,
    (available) =>
      `La anulación devuelve ${formatMoney(cents)} en efectivo y pasa el efectivo que debería haber en la caja (${available}). Anular cuando haya ese efectivo en la caja.`,
  );
}

function addPayments(target, rows) {
  for (const r of rows) target[r.method] += r.amount;
}

// Resumen de una caja calculado de las operaciones que se registraron en ella. Una venta o un abono anulado en la
// misma caja no cuenta; uno de otra caja anulado en esta devuelve su dinero hoy (earlierVoids).
export function summarizeSession(db, session) {
  const id = session.id;
  const one = (sql) => db.prepare(sql).get(id, id);
  const sales = one(
    `SELECT count(*) AS count, coalesce(sum(s.total_cents), 0) AS total, coalesce(sum(sc.credit_cents), 0) AS credit
     FROM sales s LEFT JOIN sale_credits sc ON sc.sale_id = s.id
     WHERE s.cash_session_id = ? AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.id AND v.cash_session_id = ?)`,
  );
  const salesByMethod = zeroMethods();
  addPayments(
    salesByMethod,
    db
      .prepare(
        `SELECT p.method, sum(p.amount_cents) AS amount FROM sale_payments p JOIN sales s ON s.id = p.sale_id
         WHERE s.cash_session_id = ? AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.id AND v.cash_session_id = ?)
         GROUP BY p.method`,
      )
      .all(id, id),
  );
  const voided = one(
    `SELECT count(*) AS count, coalesce(sum(s.total_cents), 0) AS total FROM sale_voids v JOIN sales s ON s.id = v.sale_id
     WHERE v.cash_session_id = ? AND s.cash_session_id IS ?`,
  );
  const payments = one(
    `SELECT count(*) AS count, coalesce(sum(p.amount_cents), 0) AS total FROM credit_payments p
     WHERE p.cash_session_id = ? AND NOT EXISTS
       (SELECT 1 FROM credit_payment_voids v WHERE v.payment_id = p.id AND v.cash_session_id = ?)`,
  );
  const paymentsByMethod = zeroMethods();
  addPayments(
    paymentsByMethod,
    db
      .prepare(
        `SELECT m.method, sum(m.amount_cents) AS amount FROM credit_payment_methods m JOIN credit_payments p ON p.id = m.payment_id
         WHERE p.cash_session_id = ? AND NOT EXISTS
           (SELECT 1 FROM credit_payment_voids v WHERE v.payment_id = p.id AND v.cash_session_id = ?)
         GROUP BY m.method`,
      )
      .all(id, id),
  );
  // Una fila por método de cada anulación; LEFT JOIN para contar también la venta fiada entera, que no tiene pagos.
  const earlier = db
    .prepare(
      `SELECT v.id, p.method, p.amount_cents AS amount FROM sale_voids v JOIN sales s ON s.id = v.sale_id
         LEFT JOIN sale_payments p ON p.sale_id = s.id
       WHERE v.cash_session_id = ? AND s.cash_session_id IS NOT ?
       UNION ALL
       SELECT v.id, m.method, m.amount_cents FROM credit_payment_voids v JOIN credit_payments p ON p.id = v.payment_id
         LEFT JOIN credit_payment_methods m ON m.payment_id = p.id
       WHERE v.cash_session_id = ? AND p.cash_session_id IS NOT ?`,
    )
    .all(id, id, id, id);
  const earlierByMethod = zeroMethods();
  addPayments(
    earlierByMethod,
    earlier.filter((r) => r.method !== null),
  );
  const earlierCount = new Set(earlier.map((r) => r.id)).size;
  // Lo devuelto de una venta a crédito baja primero la deuda; solo el resto sale de la gaveta.
  const returns = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(r.refund_cents), 0) AS total, coalesce(sum(rc.credit_cents), 0) AS credit
       FROM sale_returns r LEFT JOIN sale_return_credits rc ON rc.return_id = r.id WHERE r.cash_session_id = ?`,
    )
    .get(id);
  const withdrawals = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(w.amount_cents), 0) AS total FROM cash_withdrawals w
       WHERE w.session_id = ? AND NOT EXISTS (SELECT 1 FROM cash_withdrawal_voids v WHERE v.withdrawal_id = w.id)`,
    )
    .get(id);
  const summary = {
    businessDate: session.business_date,
    openingFundCents: session.opening_fund_cents,
    sales: { count: sales.count, totalCents: sales.total, creditCents: sales.credit, byMethod: salesByMethod },
    voidedSales: { count: voided.count, totalCents: voided.total },
    creditPayments: { count: payments.count, totalCents: payments.total, byMethod: paymentsByMethod },
    earlierVoids: { count: earlierCount, byMethod: earlierByMethod },
    returns: { count: returns.count, totalCents: returns.total, creditCents: returns.credit, cashCents: returns.total - returns.credit },
    withdrawals: { count: withdrawals.count, totalCents: withdrawals.total },
  };
  return { ...summary, expectedCashCents: expectedCash(summary) };
}

const userName = (db, id) => db.prepare('SELECT full_name FROM users WHERE id = ?').pluck().get(id);

function closingOut(db, row) {
  const reopening = db.prepare('SELECT * FROM cash_reopenings WHERE closing_id = ?').get(row.id);
  return {
    id: row.id,
    countedCashCents: row.counted_cash_cents,
    expectedCashCents: row.expected_cash_cents,
    differenceCents: row.counted_cash_cents - row.expected_cash_cents,
    note: row.note,
    createdAt: row.created_at,
    userName: userName(db, row.user_id),
    reopening: reopening ? { reason: reopening.reason, createdAt: reopening.created_at, userName: userName(db, reopening.user_id) } : null,
  };
}

function withdrawalsOf(db, sessionId) {
  return db
    .prepare(
      `SELECT w.*, u.full_name AS user_name, v.reason AS void_reason, v.created_at AS voided_at, vu.full_name AS voided_by
       FROM cash_withdrawals w JOIN users u ON u.id = w.user_id
       LEFT JOIN cash_withdrawal_voids v ON v.withdrawal_id = w.id LEFT JOIN users vu ON vu.id = v.user_id
       WHERE w.session_id = ? ORDER BY w.created_at, w.rowid`,
    )
    .all(sessionId)
    .map((w) => ({
      id: w.id,
      amountCents: w.amount_cents,
      reason: w.reason,
      createdAt: w.created_at,
      userName: w.user_name,
      void: w.void_reason === null ? null : { reason: w.void_reason, createdAt: w.voided_at, userName: w.voided_by },
    }));
}

// Una caja con su resumen: el guardado en el cierre vigente si está cerrada (no cambia), o el calculado si está abierta.
function sessionOut(db, session, now) {
  const closing = activeClosing(db, session.id);
  const closings = db.prepare('SELECT * FROM cash_closings WHERE session_id = ? ORDER BY created_at, rowid').all(session.id);
  const latest = latestSession(db);
  const open = closing === null;
  const date = today(now);
  return {
    id: session.id,
    businessDate: session.business_date,
    openingFundCents: session.opening_fund_cents,
    fixedFundCents: session.fixed_fund_cents,
    openedAt: session.created_at,
    openedBy: userName(db, session.user_id),
    state: open ? (session.business_date === date ? 'open' : 'stale') : 'closed',
    summary: open ? summarizeSession(db, session) : JSON.parse(closing.summary),
    closing: closing ? closingOut(db, closing) : null,
    closings: closings.map((c) => closingOut(db, c)),
    withdrawals: withdrawalsOf(db, session.id),
    reopenable: !open && session.business_date === date && latest.id === session.id,
  };
}

export function getCashStatus(db, _args = {}, { now = () => new Date() } = {}) {
  const at = now();
  const { today: date, state, session } = cashState(db, at);
  return { today: date, state, fixedFundCents: fixedFund(db), session: session ? sessionOut(db, session, at) : null };
}

export function getCashSession(db, args = {}, { now = () => new Date() } = {}) {
  return sessionOut(db, findSession(db, args.id), now());
}

// Cajas de la más reciente a la más antigua (RD-18), con lo esperado, lo contado y la diferencia del cierre vigente.
export function listCashSessions(db, args = {}, { now = () => new Date() } = {}) {
  const total = db.prepare('SELECT count(*) FROM cash_sessions').pluck().get();
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT s.*, u.full_name AS user_name, c.counted_cash_cents, c.expected_cash_cents, c.created_at AS closed_at,
         (SELECT count(*) FROM cash_reopenings r JOIN cash_closings rc ON rc.id = r.closing_id WHERE rc.session_id = s.id) AS reopenings
       FROM cash_sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN cash_closings c ON c.session_id = s.id AND NOT EXISTS (SELECT 1 FROM cash_reopenings r WHERE r.closing_id = c.id)
       ORDER BY s.business_date DESC LIMIT ? OFFSET ?`,
    )
    .all(info.pageSize, info.offset);
  const date = today(now());
  return {
    rows: rows.map((r) => ({
      id: r.id,
      businessDate: r.business_date,
      openedBy: r.user_name,
      openingFundCents: r.opening_fund_cents,
      state: r.closed_at ? 'closed' : r.business_date === date ? 'open' : 'stale',
      closedAt: r.closed_at,
      expectedCashCents: r.expected_cash_cents,
      countedCashCents: r.counted_cash_cents,
      differenceCents: r.closed_at ? r.counted_cash_cents - r.expected_cash_cents : null,
      reopenings: r.reopenings,
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

// Abre la caja de hoy con el fondo contado, que la pantalla trae escrito con el fondo fijo de la configuración.
// args: { id, openingFundCents }.
export function openCash(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const previous = db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id);
    if (previous) {
      if (previous.user_id !== actor.id || previous.opening_fund_cents !== args.openingFundCents) throw new UserError(REPEATED);
      return { duplicate: true, session: sessionOut(db, previous, at) };
    }
    const current = cashState(db, at);
    if (current.state === 'open') throw new UserError(ALREADY_OPEN);
    if (current.state !== 'none') throw stateError(current);
    const fund = money(args.openingFundCents, 'openingFundCents', { empty: 'Ingresar el fondo con que se abre la caja.' });
    const fixed = fixedFund(db);
    const date = today(at);
    db.prepare(
      'INSERT INTO cash_sessions (id, business_date, opening_fund_cents, fixed_fund_cents, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, date, fund, fixed, actor.id, at.toISOString());
    recordAudit(db, {
      actor,
      action: 'cash_opened',
      entity: 'cash_session',
      entityId: id,
      after: { businessDate: date, openingFundCents: fund, ...(fixed !== fund ? { configuredFundCents: fixed } : {}) },
      at,
    });
    return { duplicate: false, session: sessionOut(db, findSession(db, id), at) };
  })();
}

// Salida de efectivo para gastos, con monto y motivo. No puede pasar el efectivo que debería haber en la gaveta.
// args: { id, amountCents, reason }.
export function registerWithdrawal(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const previous = db.prepare('SELECT * FROM cash_withdrawals WHERE id = ?').get(id);
    if (previous) {
      if (previous.user_id !== actor.id || previous.amount_cents !== args.amountCents) throw new UserError(REPEATED);
      return { duplicate: true, session: sessionOut(db, findSession(db, previous.session_id), at) };
    }
    const session = requireOpenCash(db, at);
    const amount = money(args.amountCents, 'amountCents', {
      empty: 'Ingresar el monto de la salida.',
      zero: 'El monto tiene que ser mayor que 0.',
    });
    const problem = reasonProblem(args.reason, 'salida');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    requireCashFor(
      db,
      session,
      amount,
      (available) => `La salida pasa el efectivo que debería haber en la caja (${available}). Revisar el monto.`,
      { field: 'amountCents' },
    );
    db.prepare('INSERT INTO cash_withdrawals (id, session_id, amount_cents, reason, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      session.id,
      amount,
      reason,
      actor.id,
      at.toISOString(),
    );
    recordAudit(db, {
      actor,
      action: 'cash_withdrawal',
      entity: 'cash_session',
      entityId: session.id,
      after: { businessDate: session.business_date, withdrawalCents: amount, cashReason: reason },
      at,
    });
    return { duplicate: false, session: sessionOut(db, session, at) };
  })();
}

// Anula una salida registrada por error, con motivo, mientras su caja sigue abierta (RD-27).
// args: { id, withdrawalId, reason }.
export function voidWithdrawal(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const withdrawal =
      typeof args.withdrawalId === 'string'
        ? db.prepare('SELECT * FROM cash_withdrawals WHERE id = ?').get(args.withdrawalId.toLowerCase())
        : null;
    if (!withdrawal) throw new UserError(WITHDRAWAL_MISSING);
    const session = findSession(db, withdrawal.session_id);
    const previous = db.prepare('SELECT * FROM cash_withdrawal_voids WHERE id = ?').get(id);
    if (previous) {
      if (previous.withdrawal_id !== withdrawal.id || previous.user_id !== actor.id) throw new UserError(REPEATED);
      return { duplicate: true, session: sessionOut(db, session, at) };
    }
    if (db.prepare('SELECT 1 FROM cash_withdrawal_voids WHERE withdrawal_id = ?').get(withdrawal.id))
      throw new UserError(WITHDRAWAL_VOIDED);
    if (activeClosing(db, session.id)) throw new UserError(WITHDRAWAL_CLOSED);
    // Como al registrarla: solo en la caja de hoy, no en una que quedó abierta de otro día.
    if (requireOpenCash(db, at).id !== session.id) throw new UserError(WITHDRAWAL_CLOSED);
    const problem = reasonProblem(args.reason, 'anulación');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const withdrawalValues = {
      businessDate: session.business_date,
      withdrawalCents: withdrawal.amount_cents,
      cashReason: withdrawal.reason,
    };
    db.prepare('INSERT INTO cash_withdrawal_voids (id, withdrawal_id, reason, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      withdrawal.id,
      reason,
      actor.id,
      at.toISOString(),
    );
    recordAudit(db, {
      actor,
      action: 'cash_withdrawal_voided',
      entity: 'cash_session',
      entityId: session.id,
      before: { ...withdrawalValues, voided: false },
      after: { ...withdrawalValues, voidReason: reason, voided: true },
      at,
    });
    return { duplicate: false, session: sessionOut(db, session, at) };
  })();
}

// Cierra la caja abierta, de hoy o del día anterior, con el efectivo contado. Guarda el resumen del momento: el cierre
// ya no cambia aunque después se anule algo. args: { id, countedCashCents, note }.
export function closeCash(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const previous = db.prepare('SELECT * FROM cash_closings WHERE id = ?').get(id);
    if (previous) {
      if (previous.user_id !== actor.id || previous.counted_cash_cents !== args.countedCashCents) throw new UserError(REPEATED);
      return { duplicate: true, session: sessionOut(db, findSession(db, previous.session_id), at) };
    }
    const current = cashState(db, at);
    const { state, session } = current;
    if (state === 'closed') throw new UserError(CLOSED_AGAIN, { code: CASH_DAY_CLOSED });
    if (state === 'none') throw new UserError(NOTHING_TO_CLOSE, { code: CASH_NOT_OPEN });
    if (state === 'clock') throw stateError(current);
    const counted = money(args.countedCashCents, 'countedCashCents', { empty: 'Ingresar el efectivo contado en la gaveta.' });
    if (args.note !== null && args.note !== undefined && typeof args.note !== 'string') throw new TypeError('note tiene que ser texto');
    const problem = noteProblem(args.note ?? '');
    if (problem) throw new UserError(problem, { field: 'note' });
    const note = cleanText(args.note ?? '') || null;
    const summary = summarizeSession(db, session);
    const difference = counted - summary.expectedCashCents;
    db.prepare(
      `INSERT INTO cash_closings (id, session_id, counted_cash_cents, expected_cash_cents, summary, note, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, session.id, counted, summary.expectedCashCents, JSON.stringify(summary), note, actor.id, at.toISOString());
    recordAudit(db, {
      actor,
      action: 'cash_closed',
      entity: 'cash_session',
      entityId: session.id,
      before: { businessDate: session.business_date, state: 'open', expectedCashCents: summary.expectedCashCents },
      after: {
        businessDate: session.business_date,
        state: 'closed',
        expectedCashCents: summary.expectedCashCents,
        countedCashCents: counted,
        differenceCents: difference,
        ...(note ? { note } : {}),
      },
      at,
    });
    return { duplicate: false, session: sessionOut(db, session, at) };
  })();
}

// Reabre el cierre de la caja de hoy, con motivo (plan, Fase 7). El cierre queda guardado y el siguiente es otro.
// args: { id, sessionId, reason }.
export function reopenCash(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const session = findSession(db, args.sessionId);
    const previous = db
      .prepare('SELECT r.*, c.session_id FROM cash_reopenings r JOIN cash_closings c ON c.id = r.closing_id WHERE r.id = ?')
      .get(id);
    if (previous) {
      if (previous.session_id !== session.id || previous.user_id !== actor.id) throw new UserError(REPEATED);
      return { duplicate: true, session: sessionOut(db, session, at) };
    }
    const closing = activeClosing(db, session.id);
    if (!closing) throw new UserError(NOT_CLOSED);
    const current = cashState(db, at);
    if (current.state === 'clock') throw stateError(current);
    // Reabrir otro día dejaría una caja vieja abierta que frena las ventas de hoy.
    if (session.business_date !== current.today) throw new UserError(ONLY_TODAY);
    const problem = reasonProblem(args.reason, 'reapertura');
    if (problem) throw new UserError(problem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const closingValues = {
      businessDate: session.business_date,
      expectedCashCents: closing.expected_cash_cents,
      countedCashCents: closing.counted_cash_cents,
      differenceCents: closing.counted_cash_cents - closing.expected_cash_cents,
    };
    db.prepare('INSERT INTO cash_reopenings (id, closing_id, reason, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      closing.id,
      reason,
      actor.id,
      at.toISOString(),
    );
    recordAudit(db, {
      actor,
      action: 'cash_reopened',
      entity: 'cash_session',
      entityId: session.id,
      before: { ...closingValues, state: 'closed' },
      after: { ...closingValues, state: 'open', cashReason: reason },
      at,
    });
    return { duplicate: false, session: sessionOut(db, session, at) };
  })();
}
