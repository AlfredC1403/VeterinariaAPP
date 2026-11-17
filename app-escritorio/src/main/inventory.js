import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { allocateOutput, sortForOutput } from './fefo.js';
import { findProduct as findItem, hasMovements, ITEM_ORDER, itemFilter, money } from './items.js';
import { getBranchSettings } from './settings.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { DEFAULT_TIME_ZONE, formatQuantityWithUnit, pluralUnit, todayLocal } from '../renderer/js/shared/format.js';
import { MAX_QUANTITY_MILLI, QUANTITY_NOT_POSITIVE, QUANTITY_SCALE, QUANTITY_TOO_LARGE } from '../renderer/js/shared/quantity.js';
import { cleanText } from '../renderer/js/shared/items.js';
import {
  ADJUSTMENT_REASONS,
  ALERT_FILTERS,
  ALREADY_VOIDED,
  ENTRY_LINES_MAX,
  daysBetween,
  expiryDateProblem,
  expiryStatus,
  IN_ONLY_COUNT,
  noteProblem,
  NOT_EXPIRED_LOT,
  OPERATION_REPEATED,
  OUT_ONLY_REASONS,
  VOIDABLE_KINDS,
  voidReasonProblem,
} from '../renderer/js/shared/inventory.js';

const PRODUCT_MISSING = 'No se encontró el producto. Volver a la lista de inventario.';
const OPERATION_MISSING = 'No se encontró la operación. Volver a abrir el producto para ver el historial actual.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOID_OF_VOID = 'Una anulación no se anula. Para volver a sumar o restar, registrar una entrada o hacer un ajuste.';
const WHOLE_ONLY = 'Este producto se maneja por unidad: la cantidad tiene que ser entera.';

// Existencia por lote y, por producto, la suma y el vencimiento más cercano de los lotes que todavía tienen algo.
// Recorre los índices (lot_id, qty_milli) sin leer la tabla (plan, sección 2).
const STOCK_CTE = `
  WITH lot_stock AS (SELECT lot_id, sum(qty_milli) AS stock FROM inventory_movements GROUP BY lot_id),
  item_stock AS (
    SELECT l.item_id, sum(ls.stock) AS stock, min(CASE WHEN ls.stock > 0 THEN l.expires_on END) AS next_expiry
    FROM lot_stock ls JOIN lots l ON l.id = ls.lot_id GROUP BY l.item_id
  )`;

const findProduct = (db, id) => findItem(db, id, PRODUCT_MISSING);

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

// Por acabarse: en la cantidad mínima de la sucursal o debajo. Sin existencia es Agotado aunque falte la cantidad mínima.
const isLow = (stockMilli, ctx) => stockMilli <= 0 || (ctx.minQuantityMilli !== null && stockMilli <= ctx.minQuantityMilli);

// Condición SQL de cada alerta sobre las columnas stock y days_left, con sus parámetros; la misma para la lista y para Inicio.
function alertConditions(ctx) {
  const low =
    ctx.minQuantityMilli === null ? { sql: 'stock <= 0', params: [] } : { sql: 'stock <= ?', params: [Math.max(ctx.minQuantityMilli, 0)] };
  return {
    expired: { sql: 'days_left < 0', params: [] },
    red: { sql: 'days_left BETWEEN 0 AND ?', params: [ctx.urgentDays] },
    yellow: { sql: 'days_left BETWEEN ? AND ?', params: [ctx.urgentDays + 1, ctx.warningDays] },
    low,
    any: { sql: `(days_left <= ? OR ${low.sql})`, params: [ctx.warningDays, ...low.params] },
  };
}

function alertsOf(stockMilli, nextExpiry, ctx) {
  return {
    expiryStatus: expiryStatus(nextExpiry, ctx.today, ctx),
    daysLeft: nextExpiry ? daysBetween(ctx.today, nextExpiry) : null,
    low: isLow(stockMilli, ctx),
  };
}

export function lotsOf(db, itemId) {
  return db
    .prepare(
      `SELECT l.id, l.expires_on, l.created_at, coalesce(sum(m.qty_milli), 0) AS stock
       FROM lots l LEFT JOIN inventory_movements m ON m.lot_id = l.id
       WHERE l.item_id = ? GROUP BY l.id`,
    )
    .all(itemId)
    .map((r) => ({ id: r.id, expiresOn: r.expires_on, createdAt: r.created_at, stock: r.stock }));
}

// Un producto con su existencia, sus lotes con algo (primero el que vence antes) y sus alertas.
export function getInventoryItem(db, args = {}, { now = () => new Date() } = {}) {
  const product = findProduct(db, args.id);
  const ctx = alertContext(db, now);
  const lots = sortForOutput(lotsOf(db, product.id).filter((lot) => lot.stock > 0)).map((lot) => ({
    id: lot.id,
    expiresOn: lot.expiresOn,
    createdAt: lot.createdAt,
    stockMilli: lot.stock,
    expiryStatus: expiryStatus(lot.expiresOn, ctx.today, ctx),
    daysLeft: lot.expiresOn ? daysBetween(ctx.today, lot.expiresOn) : null,
  }));
  const stockMilli = lots.reduce((sum, lot) => sum + lot.stockMilli, 0);
  const saleUnits = db
    .prepare('SELECT id, name, factor_milli FROM item_sale_units WHERE item_id = ? AND active = 1 ORDER BY factor_milli, name_key, id')
    .all(product.id)
    .map((r) => ({ id: r.id, name: r.name, factorMilli: r.factor_milli }));
  return {
    ...product,
    stockMilli,
    lots,
    saleUnits,
    hasMovements: hasMovements(db, product.id),
    today: ctx.today,
    ...alertsOf(stockMilli, lots.find((l) => l.expiresOn)?.expiresOn ?? null, ctx),
  };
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
  const condition = alertConditions(ctx)[alert] ?? { sql: '1', params: [] };
  const expiryOrder = ['any', 'expired', 'red', 'yellow'].includes(alert) ? 'i.next_expiry IS NULL, i.next_expiry, ' : '';
  // julianday da días enteros entre dos fechas aaaa-mm-dd. La lista se llama i como items para ordenar con ITEM_ORDER.
  const from = `${STOCK_CTE}, listed AS (
      SELECT i.id, i.code, i.name, i.name_key, i.active, c.name AS category_name, u.name AS unit_name,
        coalesce(s.stock, 0) AS stock, s.next_expiry, CAST(julianday(s.next_expiry) - julianday(?) AS INTEGER) AS days_left
      FROM items i JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id
      LEFT JOIN item_stock s ON s.item_id = i.id
      WHERE ${where.join(' AND ')}
    )
    SELECT * FROM listed i WHERE ${condition.sql}`;
  const allParams = [ctx.today, ...params, ...condition.params];
  const total = db
    .prepare(`SELECT count(*) FROM (${from})`)
    .pluck()
    .get(...allParams);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db.prepare(`${from} ORDER BY ${expiryOrder}${ITEM_ORDER} LIMIT ? OFFSET ?`).all(...allParams, info.pageSize, info.offset);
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

// Cuántos productos activos tienen cada alerta, para Inicio. Un producto vencido y por acabarse cuenta en los dos;
// attention cuenta cada producto con alguna alerta una sola vez, para el número del menú.
export function inventoryAlertSummary(db, _args = {}, { now = () => new Date() } = {}) {
  const ctx = alertContext(db, now);
  const c = alertConditions(ctx);
  const row = db
    .prepare(
      `${STOCK_CTE}, alerts AS (
         SELECT coalesce(s.stock, 0) AS stock, CAST(julianday(s.next_expiry) - julianday(?) AS INTEGER) AS days_left
         FROM items i LEFT JOIN item_stock s ON s.item_id = i.id WHERE i.kind = 'product' AND i.active = 1
       )
       SELECT coalesce(sum(${c.expired.sql}), 0) AS expired, coalesce(sum(${c.red.sql}), 0) AS red,
         coalesce(sum(${c.yellow.sql}), 0) AS yellow, coalesce(sum(${c.low.sql}), 0) AS low,
         coalesce(sum(${c.any.sql}), 0) AS attention
       FROM alerts`,
    )
    .get(ctx.today, ...c.expired.params, ...c.red.params, ...c.yellow.params, ...c.low.params, ...c.any.params);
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
  // Lo que entró y ya salió de su lote no se puede anular: la existencia del lote quedaría negativa.
  const consumed = new Set();
  if (rows.length) {
    const moves = db
      .prepare(
        `SELECT m.operation_id, m.qty_milli, l.expires_on,
           (SELECT sum(qty_milli) FROM inventory_movements s WHERE s.lot_id = m.lot_id) AS lot_stock
         FROM inventory_movements m JOIN lots l ON l.id = m.lot_id
         WHERE m.operation_id IN (${rows.map(() => '?').join(', ')}) ORDER BY m.id`,
      )
      .all(...rows.map((r) => r.id));
    for (const m of moves) {
      lotsByOperation.get(m.operation_id).push({ expiresOn: m.expires_on, qtyMilli: m.qty_milli });
      if (m.qty_milli > m.lot_stock) consumed.add(m.operation_id);
    }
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
      voidable: VOIDABLE_KINDS.includes(r.kind) && r.voided_by === null && !consumed.has(r.id),
      lots: lotsByOperation.get(r.id),
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

// El UUID lo genera la pantalla: otra cosa es un error del programa, como en flag().
export function operationId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError('id tiene que ser un UUID');
  return value.toLowerCase();
}

// Un id repetido es un reintento solo si es del mismo usuario, del mismo tipo y con los mismos datos; si no, se rechaza (RD-30).
// same(row) compara lo propio de cada operación: la cantidad y el costo de una entrada, o el motivo y la cantidad de un ajuste.
function previousOperation(db, id, actor, { kind, itemId, voidsOperationId = null, same = () => true }) {
  const row = db
    .prepare(
      `SELECT o.*, (SELECT sum(qty_milli) FROM inventory_movements m WHERE m.operation_id = o.id) AS qty
       FROM inventory_operations o WHERE o.id = ?`,
    )
    .get(id);
  if (!row) return false;
  const matches =
    row.kind === kind && row.item_id === itemId && row.user_id === actor.id && row.voids_operation_id === voidsOperationId && same(row);
  if (!matches) throw new UserError(OPERATION_REPEATED);
  return true;
}

export function quantity(value, field, { allowsFraction }) {
  if (value === null || value === undefined) throw new UserError('Ingresar la cantidad.', { field });
  if (!Number.isSafeInteger(value)) throw new TypeError(`${field} tiene que ser un entero de milésimas`);
  if (value < 1) throw new UserError(QUANTITY_NOT_POSITIVE, { field });
  if (value > MAX_QUANTITY_MILLI) throw new UserError(QUANTITY_TOO_LARGE, { field });
  if (!allowsFraction && value % QUANTITY_SCALE !== 0) throw new UserError(WHOLE_ONLY, { field });
  return value;
}

export function stockOf(db, itemId) {
  return db.prepare('SELECT coalesce(sum(qty_milli), 0) FROM inventory_movements WHERE item_id = ?').pluck().get(itemId);
}

// La existencia también tiene el tope de una cantidad, para que sumarla nunca pase del entero exacto.
function checkRoom(product, stockMilli, adding) {
  if (stockMilli + adding > MAX_QUANTITY_MILLI) {
    const room = Math.max(MAX_QUANTITY_MILLI - stockMilli, 0);
    throw new UserError(
      `La existencia pasaría del máximo. Caben ${formatQuantityWithUnit(room, product.unitName)} más: escribir esa cantidad o menos.`,
      { field: 'quantityMilli' },
    );
  }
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

export function insertLot(db, { itemId, expiresOn, unitCostCents, costFactorMilli, createdAt }) {
  return Number(
    db
      .prepare('INSERT INTO lots (item_id, expires_on, unit_cost_cents, cost_factor_milli, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(itemId, expiresOn, unitCostCents, costFactorMilli, createdAt).lastInsertRowid,
  );
}

export function insertOperation(db, values) {
  db.prepare(
    `INSERT INTO inventory_operations (id, item_id, kind, reason, note, entered_unit_name, entered_factor_milli, entered_qty_milli,
       unit_cost_cents, voids_operation_id, reference_id, user_id, created_at)
     VALUES (@id, @itemId, @kind, @reason, @note, @enteredUnitName, @enteredFactorMilli, @enteredQtyMilli, @unitCostCents,
       @voidsOperationId, @referenceId, @userId, @createdAt)`,
  ).run({
    reason: null,
    note: null,
    enteredUnitName: null,
    enteredFactorMilli: null,
    enteredQtyMilli: null,
    unitCostCents: null,
    voidsOperationId: null,
    referenceId: null,
    ...values,
  });
}

export function insertMovements(db, { operationId: id, itemId, moves, at }) {
  const insert = db.prepare(
    'INSERT INTO inventory_movements (operation_id, item_id, lot_id, qty_milli, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  for (const move of moves) insert.run(id, itemId, move.lotId, move.qtyMilli, at);
}

// Lo que la auditoría guarda de los lotes que tocó una operación: la fecha de cada uno y cuánto, con la unidad.
const lotsSnapshot = (db, moves) =>
  moves.map((m) => ({ expiresOn: db.prepare('SELECT expires_on FROM lots WHERE id = ?').pluck().get(m.lotId), qtyMilli: m.qtyMilli }));

// Registro de auditoría de una operación: la existencia antes y después, y en after lo propio de la operación (RD-33).
function auditOperation(db, actor, { action, product, operationId: id, stockBefore, after, at }) {
  const unit = { productUnitName: product.unitName };
  recordAudit(db, {
    actor,
    action,
    entity: 'product',
    entityId: product.id,
    before: { stockMilli: stockBefore, ...unit },
    after: { operationId: id, ...after, ...unit, stockMilli: stockOf(db, product.id) },
    at,
  });
}

// Entrada de mercadería (RD-28): la cantidad se escribe en la unidad del producto o en una de sus unidades de venta
// (2 sacos de 100 libras suman 200 libras) y va a un lote nuevo con su vencimiento y su costo.
export function registerEntry(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const product = findProduct(db, args.itemId);
    const same = (row) => row.entered_qty_milli === args.quantityMilli && row.unit_cost_cents === args.unitCostCents;
    if (previousOperation(db, id, actor, { kind: 'entry', itemId: product.id, same }))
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
    const stockBefore = stockOf(db, product.id);
    checkRoom(product, stockBefore, qtyMilli);
    const unitCostCents = money(args.unitCostCents, 'unitCostCents', { empty: 'Ingresar el costo. Puede ser 0.' });
    const today = todayLocal(DEFAULT_TIME_ZONE, at);
    const expiresOn = lotDate(product, args.expiresOn, { today, allowPast: false });
    const createdAt = at.toISOString();
    const lotId = insertLot(db, { itemId: product.id, expiresOn, unitCostCents, costFactorMilli: unit.factorMilli, createdAt });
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
    auditOperation(db, actor, {
      action: 'inventory_entry',
      product,
      operationId: id,
      stockBefore,
      after: {
        quantityMilli: qtyMilli,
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
// Lo que se resta sale del lote elegido o, sin lote, del que vence primero (FEFO). Lo que se suma va al lote elegido
// o a uno nuevo, con el costo actual del producto.
export function registerAdjustment(db, actor, args = {}, { now = () => new Date() } = {}) {
  const id = operationId(args.id);
  const at = now();
  return db.transaction(() => {
    const product = findProduct(db, args.itemId);
    const signed = args.direction === 'out' ? -args.quantityMilli : args.quantityMilli;
    const same = (row) => row.reason === args.reason && row.qty === signed;
    if (previousOperation(db, id, actor, { kind: 'adjustment', itemId: product.id, same }))
      return { duplicate: true, ...getInventoryItem(db, { id: product.id }, { now }) };
    if (!['in', 'out'].includes(args.direction)) throw new UserError('Elegir si el ajuste suma o resta.', { field: 'direction' });
    if (!Object.hasOwn(ADJUSTMENT_REASONS, args.reason)) throw new UserError('Seleccionar el motivo del ajuste.', { field: 'reason' });
    if (args.direction === 'in' && OUT_ONLY_REASONS.includes(args.reason)) throw new UserError(IN_ONLY_COUNT, { field: 'reason' });
    if (args.direction === 'in' && !product.active) {
      throw new UserError('El producto está desactivado. Activarlo en Productos antes de sumar existencia.', { field: 'direction' });
    }
    const qty = quantity(args.quantityMilli, 'quantityMilli', { allowsFraction: product.allowsFraction });
    const note = optionalNote(args.note);
    const createdAt = at.toISOString();
    const today = todayLocal(DEFAULT_TIME_ZONE, at);
    const stockBefore = stockOf(db, product.id);
    let moves;
    if (args.direction === 'in') {
      checkRoom(product, stockBefore, qty);
      moves = [{ lotId: inflowLot(db, product, args, { today, createdAt }), qtyMilli: qty }];
    } else {
      moves = outflow(db, product, qty, { lotId: args.lotId, onlyExpired: args.reason === 'expired', today });
    }
    insertOperation(db, { id, itemId: product.id, kind: 'adjustment', reason: args.reason, note, userId: actor.id, createdAt });
    insertMovements(db, { operationId: id, itemId: product.id, moves, at: createdAt });
    auditOperation(db, actor, {
      action: 'inventory_adjustment',
      product,
      operationId: id,
      stockBefore,
      after: {
        reason: args.reason,
        quantityMilli: args.direction === 'in' ? qty : -qty,
        lots: lotsSnapshot(db, moves),
        ...(note ? { note } : {}),
      },
      at,
    });
    return { duplicate: false, ...getInventoryItem(db, { id: product.id }, { now }) };
  })();
}

// Lote de lo que suma un conteo: uno que todavía tiene existencia, o uno nuevo con la fecha escrita.
function inflowLot(db, product, args, { today, createdAt }) {
  if (args.lotId !== null && args.lotId !== undefined) {
    const lot = Number.isSafeInteger(args.lotId) ? lotsOf(db, product.id).find((l) => l.id === args.lotId && l.stock > 0) : null;
    if (!lot) throw new UserError('Seleccionar el lote de la lista.', { field: 'lotId' });
    return lot.id;
  }
  const expiresOn = lotDate(product, args.expiresOn, { today, allowPast: true });
  return insertLot(db, { itemId: product.id, expiresOn, unitCostCents: product.costCents, costFactorMilli: QUANTITY_SCALE, createdAt });
}

// Lo vencido sin lote elegido sale solo de los lotes ya vencidos, primero el que venció antes.
function outflow(db, product, qty, { lotId, onlyExpired, today }) {
  const lots = lotsOf(db, product.id);
  const amount = (milli) => formatQuantityWithUnit(milli, product.unitName);
  if (lotId !== null && lotId !== undefined) {
    const lot = Number.isSafeInteger(lotId) ? lots.find((l) => l.id === lotId && l.stock > 0) : null;
    if (!lot) throw new UserError('Seleccionar el lote de la lista.', { field: 'lotId' });
    if (onlyExpired && !(lot.expiresOn && lot.expiresOn < today)) throw new UserError(NOT_EXPIRED_LOT, { field: 'lotId' });
    if (qty > lot.stock)
      throw new UserError(`Ese lote solo tiene ${amount(lot.stock)}. Escribir esa cantidad o menos.`, { field: 'quantityMilli' });
    return [{ lotId: lot.id, qtyMilli: -qty }];
  }
  if (onlyExpired) {
    const expired = lots.filter((l) => l.expiresOn && l.expiresOn < today);
    const result = allocateOutput(expired, qty);
    if (result.ok) return result.allocations.map((a) => ({ lotId: a.lotId, qtyMilli: -a.quantity }));
    throw new UserError(
      result.available > 0
        ? `Los lotes vencidos solo tienen ${amount(result.available)}. Escribir esa cantidad o menos, o elegir el lote.`
        : 'Este producto no tiene lotes vencidos. Elegir el lote de donde sale o cambiar el motivo.',
      { field: 'quantityMilli' },
    );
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

// Por qué no se anula lo que entró a un lote del que ya salió algo: "queda 1 pastilla", "quedan 2.5 libras".
function consumedProblem(lot, unitName) {
  const which = lot.expiresOn ? `que vence el ${lot.expiresOn}` : 'sin vencimiento';
  if (lot.stock <= 0) return `No se puede anular: todo lo que entró al lote ${which} ya salió. Para corregir, hacer un ajuste.`;
  const left = `${lot.stock === QUANTITY_SCALE ? 'queda' : 'quedan'} ${formatQuantityWithUnit(lot.stock, unitName)}`;
  return `No se puede anular: del lote ${which} ya salió parte de lo que entró y solo ${left}. Para corregir, hacer un ajuste.`;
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
    if (original.kind === 'void') throw new UserError(VOID_OF_VOID);
    if (!VOIDABLE_KINDS.includes(original.kind)) throw new UserError('Esta operación no se anula desde el inventario.');
    if (db.prepare('SELECT 1 FROM inventory_operations WHERE voids_operation_id = ?').get(target)) throw new UserError(ALREADY_VOIDED);
    const reasonProblem = voidReasonProblem(args.reason);
    if (reasonProblem) throw new UserError(reasonProblem, { field: 'reason' });
    const reason = cleanText(args.reason);
    const originalMoves = db.prepare('SELECT lot_id, qty_milli FROM inventory_movements WHERE operation_id = ? ORDER BY id').all(target);
    const stock = new Map(lotsOf(db, product.id).map((l) => [l.id, l]));
    for (const m of originalMoves) {
      const lot = stock.get(m.lot_id);
      if (m.qty_milli > 0 && lot.stock < m.qty_milli) throw new UserError(consumedProblem(lot, product.unitName));
    }
    const moves = originalMoves.map((m) => ({ lotId: m.lot_id, qtyMilli: -m.qty_milli }));
    const total = moves.reduce((sum, m) => sum + m.qtyMilli, 0);
    const stockBefore = stockOf(db, product.id);
    if (stockBefore + total > MAX_QUANTITY_MILLI) throw new UserError('No se puede anular: la existencia pasaría del máximo.');
    const createdAt = at.toISOString();
    insertOperation(db, { id, itemId: product.id, kind: 'void', note: reason, voidsOperationId: target, userId: actor.id, createdAt });
    insertMovements(db, { operationId: id, itemId: product.id, moves, at: createdAt });
    auditOperation(db, actor, {
      action: 'inventory_void',
      product,
      operationId: id,
      stockBefore,
      after: {
        voidsOperationId: target,
        voidedKind: original.kind,
        voidedAt: original.created_at,
        quantityMilli: total,
        lots: lotsSnapshot(db, moves),
        voidReason: reason,
      },
      at,
    });
    return { duplicate: false, ...getInventoryItem(db, { id: product.id }, { now }) };
  })();
}

// Entrada de varios productos a la vez, desde la pantalla Entrada de mercadería: todas o ninguna (RD-29).
// Un aviso de un producto lleva su número de línea en field, "lines.1.expiresOn", para mostrarlo junto a su campo.
export function registerEntries(db, actor, args = {}, { now = () => new Date() } = {}) {
  const lines = args.lines;
  if (!Array.isArray(lines) || lines.length === 0) throw new UserError('Agregar al menos un producto a la entrada.');
  if (lines.length > ENTRY_LINES_MAX)
    throw new UserError(`Una entrada admite hasta ${ENTRY_LINES_MAX} productos. Guardar estos y registrar el resto en otra.`);
  return db.transaction(() =>
    lines.map((line, index) => {
      try {
        return registerEntry(db, actor, line ?? {}, { now });
      } catch (error) {
        if (error instanceof UserError) {
          throw new UserError(error.message, { code: error.code, field: `lines.${index}.${error.field ?? 'itemId'}` });
        }
        throw error;
      }
    }),
  )();
}
