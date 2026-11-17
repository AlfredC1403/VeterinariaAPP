import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { allocateOutput } from './fefo.js';
import { checkId, ITEM_ORDER, itemFilter, money } from './items.js';
import { getBranchSettings } from './settings.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { DEFAULT_TIME_ZONE, formatQuantityWithUnit, pluralUnit, todayLocal } from '../renderer/js/shared/format.js';
import { MAX_QUANTITY_MILLI, QUANTITY_NOT_POSITIVE, QUANTITY_SCALE, QUANTITY_TOO_LARGE } from '../renderer/js/shared/quantity.js';
import { cleanText, PRODUCT_NOT_FOUND } from '../renderer/js/shared/items.js';
import {
  ADJUSTMENT_REASONS,
  ALERT_FILTERS,
  ALREADY_VOIDED,
  daysBetween,
  expiryDateProblem,
  expiryStatus,
  IN_ONLY_COUNT,
  NO_EXPIRY,
  noteProblem,
  OPERATION_REPEATED,
  OUT_ONLY_REASONS,
  VOIDABLE_KINDS,
  voidReasonProblem,
} from '../renderer/js/shared/inventory.js';

const PRODUCT_MISSING = 'No se encontró el producto. Volver a la lista de inventario.';
const OPERATION_MISSING = 'No se encontró la operación. Volver a abrir el producto para ver el historial actual.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHOLE_ONLY = 'Este producto se maneja por unidad: la cantidad tiene que ser entera.';

const PRODUCT_SQL = `
  SELECT i.id, i.code, i.name, i.unit_id, i.allows_fraction, i.tracks_expiry, i.cost_cents, i.price_cents, i.active,
    c.name AS category_name, u.name AS unit_name
  FROM items i JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id`;

// Existencia por lote y, por producto, la suma y el vencimiento más cercano de los lotes que todavía tienen algo.
// Recorre los índices (lot_id, qty_milli) sin leer la tabla (plan, sección 2).
const STOCK_CTE = `
  WITH lot_stock AS (SELECT lot_id, sum(qty_milli) AS stock FROM inventory_movements GROUP BY lot_id),
  item_stock AS (
    SELECT l.item_id, sum(ls.stock) AS stock, min(CASE WHEN ls.stock > 0 THEN l.expires_on END) AS next_expiry
    FROM lot_stock ls JOIN lots l ON l.id = ls.lot_id GROUP BY l.item_id
  )`;

function productFromRow(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    categoryName: row.category_name,
    unitName: row.unit_name,
    allowsFraction: row.allows_fraction === 1,
    tracksExpiry: row.tracks_expiry === 1,
    costCents: row.cost_cents,
    priceCents: row.price_cents,
    active: row.active === 1,
  };
}

function findProduct(db, id) {
  const row = db.prepare(`${PRODUCT_SQL} WHERE i.id = ? AND i.kind = 'product'`).get(checkId(id, PRODUCT_MISSING, PRODUCT_NOT_FOUND));
  if (!row) throw new UserError(PRODUCT_MISSING, { code: PRODUCT_NOT_FOUND });
  return productFromRow(row);
}

// Lo que usan las alertas: los días de la configuración y la fecha de hoy en Honduras (RD-36).
function alertContext(db, now) {
  const s = getBranchSettings(db);
  return {
    today: todayLocal(DEFAULT_TIME_ZONE, now()),
    warningDays: s.expiryWarningDays,
    urgentDays: s.expiryUrgentDays,
    minQuantityMilli: s.minQuantityMilli,
  };
}

function alertsOf(stockMilli, nextExpiry, ctx) {
  return {
    expiryStatus: expiryStatus(nextExpiry, ctx.today, ctx),
    daysLeft: nextExpiry ? daysBetween(ctx.today, nextExpiry) : null,
    low: ctx.minQuantityMilli !== null && stockMilli <= ctx.minQuantityMilli,
  };
}

function lotsOf(db, itemId) {
  return db
    .prepare(
      `SELECT l.id, l.expires_on, coalesce(sum(m.qty_milli), 0) AS stock
       FROM lots l LEFT JOIN inventory_movements m ON m.lot_id = l.id
       WHERE l.item_id = ? GROUP BY l.id`,
    )
    .all(itemId)
    .map((r) => ({ id: r.id, expiresOn: r.expires_on, stock: r.stock }));
}

const byExpiry = (a, b) => {
  if (a.expiresOn === b.expiresOn) return a.id - b.id;
  if (!a.expiresOn) return 1;
  if (!b.expiresOn) return -1;
  return a.expiresOn < b.expiresOn ? -1 : 1;
};

// Un producto con su existencia, sus lotes con algo (primero el que vence antes) y sus alertas.
export function getInventoryItem(db, args = {}, { now = () => new Date() } = {}) {
  const product = findProduct(db, args.id);
  const ctx = alertContext(db, now);
  const lots = lotsOf(db, product.id)
    .filter((lot) => lot.stock > 0)
    .sort(byExpiry)
    .map((lot) => ({
      id: lot.id,
      expiresOn: lot.expiresOn,
      stockMilli: lot.stock,
      expiryStatus: expiryStatus(lot.expiresOn, ctx.today, ctx),
      daysLeft: lot.expiresOn ? daysBetween(ctx.today, lot.expiresOn) : null,
    }));
  const stockMilli = lots.reduce((sum, lot) => sum + lot.stockMilli, 0);
  const saleUnits = db
    .prepare('SELECT id, name, factor_milli FROM item_sale_units WHERE item_id = ? AND active = 1 ORDER BY factor_milli, name_key, id')
    .all(product.id)
    .map((r) => ({ id: r.id, name: r.name, factorMilli: r.factor_milli }));
  const hasMovements = Boolean(db.prepare('SELECT 1 FROM inventory_operations WHERE item_id = ? LIMIT 1').get(product.id));
  return {
    ...product,
    stockMilli,
    lots,
    saleUnits,
    hasMovements,
    today: ctx.today,
    ...alertsOf(stockMilli, lots.find((l) => l.expiresOn)?.expiresOn ?? null, ctx),
  };
}

// Condición SQL de cada filtro de alerta, sobre las columnas stock y days_left de la consulta de la lista.
function alertCondition(alert, ctx) {
  const low = ctx.minQuantityMilli === null ? '0' : `coalesce(s.stock, 0) <= ${ctx.minQuantityMilli}`;
  const conditions = {
    expired: 'days_left < 0',
    red: `days_left BETWEEN 0 AND ${ctx.urgentDays}`,
    yellow: `days_left BETWEEN ${ctx.urgentDays + 1} AND ${ctx.warningDays}`,
    low,
    any: `(days_left <= ${ctx.warningDays} OR ${low})`,
  };
  return conditions[alert] ?? null;
}

// Lista de inventario: existencia de cada producto, con búsqueda, filtros por categoría, estado y alerta, y paginación (RD-18).
// Con un filtro de alerta la lista va del que vence antes al que vence después; los que solo están por acabarse, al final.
export function listInventory(db, args = {}, { now = () => new Date() } = {}) {
  const ctx = alertContext(db, now);
  const { where, params } = itemFilter('product', args);
  if (args.categoryId !== undefined && args.categoryId !== null) {
    if (!Number.isSafeInteger(args.categoryId)) throw new UserError('Seleccionar una categoría de la lista.', { field: 'categoryId' });
    where.push('i.category_id = ?');
    params.push(args.categoryId);
  }
  const alert = ALERT_FILTERS.includes(args.alert) ? args.alert : 'all';
  const condition = alertCondition(alert, ctx);
  if (condition) where.push(condition);
  const expiryOrder = ['any', 'expired', 'red', 'yellow'].includes(alert) ? 's.next_expiry IS NULL, s.next_expiry, ' : '';
  // julianday da días enteros entre dos fechas aaaa-mm-dd.
  const from = `${STOCK_CTE}
    SELECT i.id, i.code, i.name, i.active, i.allows_fraction, c.name AS category_name, u.name AS unit_name,
      coalesce(s.stock, 0) AS stock, s.next_expiry, CAST(julianday(s.next_expiry) - julianday(?) AS INTEGER) AS days_left
    FROM items i JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id
    LEFT JOIN item_stock s ON s.item_id = i.id`;
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) FROM (${from} WHERE ${whereSql})`)
    .pluck()
    .get(ctx.today, ...params);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(`${from} WHERE ${whereSql} ORDER BY ${expiryOrder}${ITEM_ORDER} LIMIT ? OFFSET ?`)
    .all(ctx.today, ...params, info.pageSize, info.offset);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      categoryName: r.category_name,
      unitName: r.unit_name,
      active: r.active === 1,
      stockMilli: r.stock,
      nextExpiry: r.next_expiry,
      ...alertsOf(r.stock, r.next_expiry, ctx),
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
    settings: { warningDays: ctx.warningDays, urgentDays: ctx.urgentDays, minQuantityMilli: ctx.minQuantityMilli, today: ctx.today },
  };
}

// Cuántos productos activos tienen cada alerta, para Inicio. Un producto vencido y por acabarse cuenta en los dos.
export function inventoryAlertSummary(db, _args = {}, { now = () => new Date() } = {}) {
  const ctx = alertContext(db, now);
  const low = ctx.minQuantityMilli === null ? '0' : `coalesce(s.stock, 0) <= ${ctx.minQuantityMilli}`;
  const row = db
    .prepare(
      `${STOCK_CTE}, alerts AS (
         SELECT CAST(julianday(s.next_expiry) - julianday(?) AS INTEGER) AS days_left, ${low} AS low
         FROM items i LEFT JOIN item_stock s ON s.item_id = i.id WHERE i.kind = 'product' AND i.active = 1
       )
       SELECT coalesce(sum(days_left < 0), 0) AS expired,
         coalesce(sum(days_left BETWEEN 0 AND ?), 0) AS red,
         coalesce(sum(days_left BETWEEN ? AND ?), 0) AS yellow,
         coalesce(sum(low), 0) AS low
       FROM alerts`,
    )
    .get(ctx.today, ctx.urgentDays, ctx.urgentDays + 1, ctx.warningDays);
  return { ...row, settings: { warningDays: ctx.warningDays, urgentDays: ctx.urgentDays, minQuantityMilli: ctx.minQuantityMilli } };
}

// Historial de un producto (kardex): cada operación con lo que movió, el saldo después de ella y si se anuló.
export function listKardex(db, args = {}) {
  const product = findProduct(db, args.itemId);
  const total = db.prepare('SELECT count(*) FROM inventory_operations WHERE item_id = ?').pluck().get(product.id);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `WITH ops AS (
         SELECT o.rowid AS seq, o.*, (SELECT coalesce(sum(qty_milli), 0) FROM inventory_movements m WHERE m.operation_id = o.id) AS qty
         FROM inventory_operations o WHERE o.item_id = ?
       ), balanced AS (SELECT ops.*, sum(qty) OVER (ORDER BY created_at, seq) AS balance FROM ops)
       SELECT b.*, u.full_name AS user_name, v.id AS voided_by, v.created_at AS voided_at, v.note AS void_reason
       FROM balanced b JOIN users u ON u.id = b.user_id
       LEFT JOIN inventory_operations v ON v.voids_operation_id = b.id
       ORDER BY b.created_at DESC, b.seq DESC LIMIT ? OFFSET ?`,
    )
    .all(product.id, info.pageSize, info.offset);
  const lotsByOperation = new Map(rows.map((r) => [r.id, []]));
  if (rows.length) {
    const moves = db
      .prepare(
        `SELECT m.operation_id, m.qty_milli, l.expires_on FROM inventory_movements m JOIN lots l ON l.id = m.lot_id
         WHERE m.operation_id IN (${rows.map(() => '?').join(', ')}) ORDER BY m.id`,
      )
      .all(...rows.map((r) => r.id));
    for (const m of moves) lotsByOperation.get(m.operation_id).push({ expiresOn: m.expires_on, qtyMilli: m.qty_milli });
  }
  return {
    product: { id: product.id, name: product.name, unitName: product.unitName },
    rows: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      reason: r.reason,
      note: r.note,
      createdAt: r.created_at,
      userName: r.user_name,
      qtyMilli: r.qty,
      balanceMilli: r.balance,
      enteredUnitName: r.entered_unit_name,
      enteredQtyMilli: r.entered_qty_milli,
      unitCostCents: r.unit_cost_cents,
      voidsOperationId: r.voids_operation_id,
      voided: r.voided_by !== null,
      voidedAt: r.voided_at,
      voidReason: r.void_reason,
      voidable: VOIDABLE_KINDS.includes(r.kind) && r.voided_by === null,
      lots: lotsByOperation.get(r.id),
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

// --- Operaciones -------------------------------------------------------------------------------------------------

// El UUID lo genera la pantalla: otra cosa es un error del programa, como en flag().
function operationId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError('id tiene que ser un UUID');
  return value.toLowerCase();
}

// Un id repetido es un reintento solo si es del mismo usuario, del mismo tipo y sobre lo mismo; si no, se rechaza (RD-30).
function previousOperation(db, id, actor, { kind, itemId, voidsOperationId = null }) {
  const row = db.prepare('SELECT kind, item_id, user_id, voids_operation_id FROM inventory_operations WHERE id = ?').get(id);
  if (!row) return false;
  if (row.kind !== kind || row.item_id !== itemId || row.user_id !== actor.id || row.voids_operation_id !== voidsOperationId) {
    throw new UserError(OPERATION_REPEATED);
  }
  return true;
}

function quantity(value, field, { allowsFraction }) {
  if (value === null || value === undefined) throw new UserError('Ingresar la cantidad.', { field });
  if (!Number.isSafeInteger(value)) throw new TypeError(`${field} tiene que ser un entero de milésimas`);
  if (value < 1) throw new UserError(QUANTITY_NOT_POSITIVE, { field });
  if (value > MAX_QUANTITY_MILLI) throw new UserError(QUANTITY_TOO_LARGE, { field });
  if (!allowsFraction && value % QUANTITY_SCALE !== 0) throw new UserError(WHOLE_ONLY, { field });
  return value;
}

function optionalNote(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError('note tiene que ser texto');
  const problem = noteProblem(value);
  if (problem) throw new UserError(problem, { field: 'note' });
  return cleanText(value) || null;
}

// Fecha del lote: obligatoria si el producto vence; sin vencimiento, no lleva.
function lotDate(product, value, { today, allowPast }) {
  if (!product.tracksExpiry) {
    if (value !== null && value !== undefined && value !== '') {
      throw new UserError('Este producto no lleva vencimiento. Dejar la fecha vacía.', { field: 'expiresOn' });
    }
    return null;
  }
  const problem = expiryDateProblem(value, { today, allowPast });
  if (problem) throw new UserError(problem, { field: 'expiresOn' });
  return value.trim();
}

function lotFor(db, itemId, expiresOn, at) {
  const found = db
    .prepare("SELECT id FROM lots WHERE item_id = ? AND coalesce(expires_on, '') = ?")
    .pluck()
    .get(itemId, expiresOn ?? '');
  if (found) return found;
  return Number(
    db.prepare('INSERT INTO lots (item_id, expires_on, created_at) VALUES (?, ?, ?)').run(itemId, expiresOn, at).lastInsertRowid,
  );
}

function insertOperation(db, values) {
  db.prepare(
    `INSERT INTO inventory_operations (id, item_id, kind, reason, note, entered_unit_name, entered_factor_milli, entered_qty_milli,
       unit_cost_cents, voids_operation_id, user_id, created_at)
     VALUES (@id, @itemId, @kind, @reason, @note, @enteredUnitName, @enteredFactorMilli, @enteredQtyMilli, @unitCostCents,
       @voidsOperationId, @userId, @createdAt)`,
  ).run({
    reason: null,
    note: null,
    enteredUnitName: null,
    enteredFactorMilli: null,
    enteredQtyMilli: null,
    unitCostCents: null,
    voidsOperationId: null,
    ...values,
  });
}

function insertMovements(db, { operationId: id, itemId, moves, at }) {
  const insert = db.prepare(
    'INSERT INTO inventory_movements (operation_id, item_id, lot_id, qty_milli, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  for (const move of moves) insert.run(id, itemId, move.lotId, move.qtyMilli, at);
}

// Lo que la auditoría guarda de los lotes que tocó una operación: la fecha de cada uno y cuánto, con la unidad.
const lotsSnapshot = (db, moves) =>
  moves.map((m) => ({ expiresOn: db.prepare('SELECT expires_on FROM lots WHERE id = ?').pluck().get(m.lotId), qtyMilli: m.qtyMilli }));

// Entrada de mercadería (RD-28): la cantidad se escribe en la unidad del producto o en una de sus unidades de venta
// (2 sacos de 100 libras suman 200 libras) y va al lote de su fecha de vencimiento.
export function registerEntry(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const product = findProduct(db, args.itemId);
    if (previousOperation(db, id, actor, { kind: 'entry', itemId: product.id }))
      return { duplicate: true, ...getInventoryItem(db, { id: product.id }, { now }) };
    if (!product.active) throw new UserError('El producto está desactivado. Activarlo en Productos antes de registrar mercadería.');
    let unit = { name: product.unitName, factorMilli: QUANTITY_SCALE };
    if (args.saleUnitId !== null && args.saleUnitId !== undefined) {
      const row = Number.isSafeInteger(args.saleUnitId)
        ? db
            .prepare('SELECT name, factor_milli FROM item_sale_units WHERE id = ? AND item_id = ? AND active = 1')
            .get(args.saleUnitId, product.id)
        : null;
      if (!row) throw new UserError('Seleccionar la unidad de la lista.', { field: 'saleUnitId' });
      unit = { name: row.name, factorMilli: row.factor_milli };
    }
    const entered = quantity(args.quantityMilli, 'quantityMilli', { allowsFraction: product.allowsFraction });
    // En BigInt: la cantidad por la equivalencia puede pasar del entero exacto de JavaScript.
    const scaled = BigInt(entered) * BigInt(unit.factorMilli);
    if (scaled % BigInt(QUANTITY_SCALE) !== 0n) {
      throw new UserError(`La cantidad en ${pluralUnit(product.unitName)} quedaría con más de 3 decimales. Escribir otra cantidad.`, {
        field: 'quantityMilli',
      });
    }
    const baseMilli = scaled / BigInt(QUANTITY_SCALE);
    if (baseMilli > BigInt(MAX_QUANTITY_MILLI)) throw new UserError(QUANTITY_TOO_LARGE, { field: 'quantityMilli' });
    const qtyMilli = Number(baseMilli);
    const unitCostCents = money(args.unitCostCents, 'unitCostCents', { empty: 'Ingresar el costo. Puede ser 0.' });
    const today = todayLocal(DEFAULT_TIME_ZONE, at);
    const expiresOn = lotDate(product, args.expiresOn, { today, allowPast: false });
    const createdAt = at.toISOString();
    const lotId = lotFor(db, product.id, expiresOn, createdAt);
    insertOperation(db, {
      id,
      itemId: product.id,
      kind: 'entry',
      enteredUnitName: unit.name,
      enteredFactorMilli: unit.factorMilli,
      enteredQtyMilli: entered,
      unitCostCents,
      userId: actor.id,
      createdAt,
    });
    insertMovements(db, { operationId: id, itemId: product.id, moves: [{ lotId, qtyMilli }], at: createdAt });
    recordAudit(db, {
      actor,
      action: 'inventory_entry',
      entity: 'product',
      entityId: product.id,
      after: {
        quantityMilli: qtyMilli,
        productUnitName: product.unitName,
        ...(unit.factorMilli === QUANTITY_SCALE && unit.name === product.unitName
          ? {}
          : { enteredQtyMilli: entered, enteredUnitName: unit.name }),
        unitCostCents,
        costUnitName: unit.name,
        expiresOn,
      },
      at,
    });
    return { duplicate: false, ...getInventoryItem(db, { id: product.id }, { now }) };
  })();
}

// Ajuste con motivo (RD-28): resta lo dañado, perdido o vencido, o corrige un conteo hacia arriba o hacia abajo.
// Lo que se resta sale del lote elegido o, sin lote, del que vence primero (FEFO).
export function registerAdjustment(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const product = findProduct(db, args.itemId);
    if (previousOperation(db, id, actor, { kind: 'adjustment', itemId: product.id }))
      return { duplicate: true, ...getInventoryItem(db, { id: product.id }, { now }) };
    if (!['in', 'out'].includes(args.direction)) throw new UserError('Elegir si el ajuste suma o resta.', { field: 'direction' });
    if (!Object.hasOwn(ADJUSTMENT_REASONS, args.reason)) throw new UserError('Seleccionar el motivo del ajuste.', { field: 'reason' });
    if (args.direction === 'in' && OUT_ONLY_REASONS.includes(args.reason)) throw new UserError(IN_ONLY_COUNT, { field: 'reason' });
    const qty = quantity(args.quantityMilli, 'quantityMilli', { allowsFraction: product.allowsFraction });
    const note = optionalNote(args.note);
    const createdAt = at.toISOString();
    let moves;
    if (args.direction === 'in') {
      const expiresOn = lotDate(product, args.expiresOn, { today: todayLocal(DEFAULT_TIME_ZONE, at), allowPast: true });
      moves = [{ lotId: lotFor(db, product.id, expiresOn, createdAt), qtyMilli: qty }];
    } else {
      moves = outflow(db, product, qty, args.lotId);
    }
    insertOperation(db, { id, itemId: product.id, kind: 'adjustment', reason: args.reason, note, userId: actor.id, createdAt });
    insertMovements(db, { operationId: id, itemId: product.id, moves, at: createdAt });
    recordAudit(db, {
      actor,
      action: 'inventory_adjustment',
      entity: 'product',
      entityId: product.id,
      after: {
        reason: args.reason,
        quantityMilli: args.direction === 'in' ? qty : -qty,
        productUnitName: product.unitName,
        lots: lotsSnapshot(db, moves),
        ...(note ? { note } : {}),
      },
      at,
    });
    return { duplicate: false, ...getInventoryItem(db, { id: product.id }, { now }) };
  })();
}

function outflow(db, product, qty, lotId) {
  const lots = lotsOf(db, product.id);
  const amount = (milli) => formatQuantityWithUnit(milli, product.unitName);
  if (lotId !== null && lotId !== undefined) {
    const lot = Number.isSafeInteger(lotId) ? lots.find((l) => l.id === lotId && l.stock > 0) : null;
    if (!lot) throw new UserError('Seleccionar el lote de la lista.', { field: 'lotId' });
    if (qty > lot.stock)
      throw new UserError(`Ese lote solo tiene ${amount(lot.stock)}. Escribir esa cantidad o menos.`, { field: 'quantityMilli' });
    return [{ lotId: lot.id, qtyMilli: -qty }];
  }
  const result = allocateOutput(lots, qty);
  if (!result.ok) {
    throw new UserError(
      result.available > 0
        ? `Solo hay ${amount(result.available)} en existencia. Escribir esa cantidad o menos.`
        : 'Este producto no tiene existencia para restar.',
      { field: 'quantityMilli' },
    );
  }
  return result.allocations.map((a) => ({ lotId: a.lotId, qtyMilli: -a.quantity }));
}

// Anula una entrada o un ajuste con su motivo (RD-27): agrega los movimientos contrarios en los mismos lotes.
// Si de un lote ya salió lo que entró, no se anula: la existencia quedaría negativa.
export function voidOperation(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const target = operationId(args.operationId);
  const at = now();
  return db.transaction(() => {
    const original = db.prepare('SELECT * FROM inventory_operations WHERE id = ?').get(target);
    if (!original) throw new UserError(OPERATION_MISSING);
    const product = findProduct(db, original.item_id);
    if (previousOperation(db, id, actor, { kind: 'void', itemId: product.id, voidsOperationId: target })) {
      return { duplicate: true, ...getInventoryItem(db, { id: product.id }, { now }) };
    }
    if (!VOIDABLE_KINDS.includes(original.kind)) throw new UserError('Esta operación no se anula desde el inventario.');
    if (db.prepare('SELECT 1 FROM inventory_operations WHERE voids_operation_id = ?').get(target)) throw new UserError(ALREADY_VOIDED);
    const reasonProblem = voidReasonProblem(args.reason);
    if (reasonProblem) throw new UserError(reasonProblem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const originalMoves = db.prepare('SELECT lot_id, qty_milli FROM inventory_movements WHERE operation_id = ? ORDER BY id').all(target);
    const stock = new Map(lotsOf(db, product.id).map((l) => [l.id, l]));
    for (const m of originalMoves) {
      const lot = stock.get(m.lot_id);
      if (m.qty_milli > 0 && lot.stock < m.qty_milli) {
        const left = formatQuantityWithUnit(lot.stock, product.unitName);
        throw new UserError(
          `No se puede anular: del lote ${lot.expiresOn ?? NO_EXPIRY.toLowerCase()} ya salió parte de lo que entró y solo quedan ${left}. Para corregir, hacer un ajuste.`,
        );
      }
    }
    const createdAt = at.toISOString();
    const moves = originalMoves.map((m) => ({ lotId: m.lot_id, qtyMilli: -m.qty_milli }));
    insertOperation(db, { id, itemId: product.id, kind: 'void', note: reason, voidsOperationId: target, userId: actor.id, createdAt });
    insertMovements(db, { operationId: id, itemId: product.id, moves, at: createdAt });
    recordAudit(db, {
      actor,
      action: 'inventory_void',
      entity: 'product',
      entityId: product.id,
      after: {
        voidedKind: original.kind,
        voidedAt: original.created_at,
        quantityMilli: moves.reduce((sum, m) => sum + m.qtyMilli, 0),
        productUnitName: product.unitName,
        lots: lotsSnapshot(db, moves),
        voidReason: reason,
      },
      at,
    });
    return { duplicate: false, ...getInventoryItem(db, { id: product.id }, { now }) };
  })();
}
