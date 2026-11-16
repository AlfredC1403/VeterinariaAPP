import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { LIST_ORDER } from './catalog.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { MAX_MONEY_CENTS, MONEY_NEGATIVE, MONEY_TOO_LARGE } from '../renderer/js/shared/money.js';
import { MAX_QUANTITY_MILLI, QUANTITY_NOT_POSITIVE, QUANTITY_SCALE, QUANTITY_TOO_LARGE } from '../renderer/js/shared/quantity.js';
import {
  cleanText,
  codeProblem,
  DUPLICATE_CODE,
  DUPLICATE_CODE_INACTIVE,
  itemKey,
  nameProblem,
  saleUnitNameProblem,
  ZERO_PRICE,
} from '../renderer/js/shared/items.js';

const PRODUCT_MISSING = 'No se encontró el producto. Volver a la lista de productos.';
const SALE_UNIT_MISSING = 'No se encontró la unidad de venta. Volver a abrir el producto.';
const STATUSES = ['active', 'inactive', 'all'];
const SEARCH_MAX = 80;
const LIKE_ESCAPE = /[\\%_]/g;
const FRACTION_FACTOR = 'Este producto no se vende con fracción: la equivalencia tiene que ser un número entero.';

const PRODUCT_SQL = `
  SELECT i.*, c.name AS category_name, c.active AS category_active, u.name AS unit_name, u.active AS unit_active
  FROM items i JOIN categories c ON c.id = i.category_id JOIN units u ON u.id = i.unit_id`;

function productFromRow(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryActive: row.category_active === 1,
    unitId: row.unit_id,
    unitName: row.unit_name,
    unitActive: row.unit_active === 1,
    allowsFraction: row.allows_fraction === 1,
    tracksExpiry: row.tracks_expiry === 1,
    costCents: row.cost_cents,
    priceCents: row.price_cents,
    active: row.active === 1,
  };
}

const saleUnitFromRow = (row) => ({
  id: row.id,
  itemId: row.item_id,
  name: row.name,
  factorMilli: row.factor_milli,
  priceCents: row.price_cents,
  active: row.active === 1,
});

// Lo que la auditoría guarda de un producto: nombres y no números de categoría y unidad, como estaban en ese momento.
const productSnapshot = (p) => ({
  code: p.code,
  name: p.name,
  categoryName: p.categoryName,
  unitName: p.unitName,
  allowsFraction: p.allowsFraction,
  tracksExpiry: p.tracksExpiry,
  costCents: p.costCents,
  priceCents: p.priceCents,
});
const saleUnitSnapshot = (s) => ({ saleUnitName: s.name, factorMilli: s.factorMilli, priceCents: s.priceCents, active: s.active });

function checkId(value, message) {
  if (!Number.isSafeInteger(value) || value < 1) throw new UserError(message);
  return value;
}

function findProduct(db, id) {
  const row = db.prepare(`${PRODUCT_SQL} WHERE i.id = ? AND i.kind = 'product'`).get(checkId(id, PRODUCT_MISSING));
  if (!row) throw new UserError(PRODUCT_MISSING);
  return productFromRow(row);
}

function findSaleUnit(db, id) {
  const row = db.prepare('SELECT * FROM item_sale_units WHERE id = ?').get(checkId(id, SALE_UNIT_MISSING));
  if (!row) throw new UserError(SALE_UNIT_MISSING);
  return saleUnitFromRow(row);
}

function textField(value, problemOf, field) {
  const problem = problemOf(value);
  if (problem) throw new UserError(problem, { field });
  return cleanText(value);
}

function money(value, field, { empty, zero = null }) {
  if (value === null || value === undefined) throw new UserError(empty, { field });
  if (!Number.isInteger(value) || value < 0) throw new UserError(MONEY_NEGATIVE, { field });
  if (value > MAX_MONEY_CENTS) throw new UserError(MONEY_TOO_LARGE, { field });
  if (zero && value === 0) throw new UserError(zero, { field });
  return value;
}

function flag(value, name) {
  if (typeof value !== 'boolean') throw new TypeError(`${name} tiene que ser verdadero o falso`);
  return value;
}

// Una categoría o unidad desactivada ya no se elige, salvo que el producto ya la tenga.
function catalogChoice(db, table, id, { field, missing, inactive, keep }) {
  if (!Number.isSafeInteger(id)) throw new UserError(missing, { field });
  const row = db.prepare(`SELECT id, active FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw new UserError(missing, { field });
  if (row.active === 0 && id !== keep) throw new UserError(inactive, { field });
  return id;
}

function checkProduct(db, args, current = null) {
  const values = {
    code: textField(args.code, codeProblem, 'code'),
    name: textField(args.name, nameProblem, 'name'),
    categoryId: catalogChoice(db, 'categories', args.categoryId, {
      field: 'categoryId',
      missing: 'Seleccionar la categoría.',
      inactive: 'Esa categoría está desactivada. Elegir otra, o activarla en Categorías y unidades.',
      keep: current?.categoryId,
    }),
    unitId: catalogChoice(db, 'units', args.unitId, {
      field: 'unitId',
      missing: 'Seleccionar la unidad.',
      inactive: 'Esa unidad está desactivada. Elegir otra, o activarla en Categorías y unidades.',
      keep: current?.unitId,
    }),
    allowsFraction: flag(args.allowsFraction, 'allowsFraction'),
    tracksExpiry: flag(args.tracksExpiry, 'tracksExpiry'),
    costCents: money(args.costCents, 'costCents', { empty: 'Ingresar el costo. Puede ser 0.' }),
    priceCents: money(args.priceCents, 'priceCents', { empty: 'Ingresar el precio.', zero: ZERO_PRICE }),
  };
  rejectDuplicateCode(db, values.code, current?.id ?? null);
  return values;
}

function rejectDuplicateCode(db, code, exceptId) {
  const other = db.prepare('SELECT active FROM items WHERE code_key = ? AND id IS NOT ?').get(itemKey(code), exceptId);
  if (other) throw new UserError(other.active ? DUPLICATE_CODE : DUPLICATE_CODE_INACTIVE, { field: 'code' });
}

function likePattern(text) {
  return `%${itemKey(text).replace(LIKE_ESCAPE, (c) => `\\${c}`)}%`;
}

function activeSaleUnits(db, ids) {
  if (!ids.length) return new Map();
  const rows = db
    .prepare(
      `SELECT * FROM item_sale_units WHERE active = 1 AND item_id IN (${ids.map(() => '?').join(', ')})
       ORDER BY factor_milli, name_key, id`,
    )
    .all(...ids);
  const byItem = new Map(ids.map((id) => [id, []]));
  for (const row of rows) byItem.get(row.item_id).push(saleUnitFromRow(row));
  return byItem;
}

// Lista de productos con búsqueda por nombre o código, filtro por categoría y estado, y paginación (RD-18).
export function listProducts(db, args = {}) {
  const status = STATUSES.includes(args.status) ? args.status : 'active';
  const search = typeof args.search === 'string' ? args.search.trim().slice(0, SEARCH_MAX) : '';
  const where = ["i.kind = 'product'"];
  const params = [];
  if (status !== 'all') {
    where.push('i.active = ?');
    params.push(status === 'active' ? 1 : 0);
  }
  if (args.categoryId !== undefined && args.categoryId !== null) {
    if (!Number.isSafeInteger(args.categoryId)) throw new UserError('Seleccionar una categoría de la lista.', { field: 'categoryId' });
    where.push('i.category_id = ?');
    params.push(args.categoryId);
  }
  if (search) {
    where.push("(i.name_key LIKE ? ESCAPE '\\' OR i.code_key LIKE ? ESCAPE '\\')");
    params.push(likePattern(search), likePattern(search));
  }
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) FROM items i WHERE ${whereSql}`)
    .pluck()
    .get(...params);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(`${PRODUCT_SQL} WHERE ${whereSql} ORDER BY i.active DESC, i.name_key, i.id LIMIT ? OFFSET ?`)
    .all(...params, info.pageSize, info.offset)
    .map(productFromRow);
  const units = activeSaleUnits(
    db,
    rows.map((r) => r.id),
  );
  return {
    rows: rows.map((r) => ({ ...r, saleUnits: units.get(r.id) })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

export function getProduct(db, args = {}) {
  const product = findProduct(db, args.id);
  const saleUnits = db
    .prepare('SELECT * FROM item_sale_units WHERE item_id = ? ORDER BY active DESC, factor_milli, name_key, id')
    .all(product.id)
    .map(saleUnitFromRow);
  return { ...product, saleUnits };
}

// Categorías y unidades para elegir: las activas, y la del producto que se está cambiando aunque esté desactivada.
// allCategories trae también las desactivadas, para filtrar la lista de productos.
export function productOptions(db, args = {}) {
  const options = (table, keep, all = false) =>
    db
      .prepare(`SELECT id, name, active FROM ${table} WHERE active = 1 OR id = ? OR ? ORDER BY ${LIST_ORDER}`)
      .all(Number.isSafeInteger(keep) ? keep : null, all ? 1 : 0)
      .map((r) => ({ id: r.id, name: r.name, active: r.active === 1 }));
  return { categories: options('categories', args.categoryId, args.allCategories === true), units: options('units', args.unitId) };
}

function insertAt(at) {
  return [at.toISOString(), at.toISOString()];
}

export function createProduct(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const v = checkProduct(db, args);
    const id = db
      .prepare(
        `INSERT INTO items (kind, code, code_key, name, name_key, category_id, unit_id, allows_fraction, tracks_expiry,
           cost_cents, price_cents, created_at, updated_at)
         VALUES ('product', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.code,
        itemKey(v.code),
        v.name,
        itemKey(v.name),
        v.categoryId,
        v.unitId,
        v.allowsFraction ? 1 : 0,
        v.tracksExpiry ? 1 : 0,
        v.costCents,
        v.priceCents,
        ...insertAt(at),
      ).lastInsertRowid;
    const created = findProduct(db, Number(id));
    recordAudit(db, { actor, action: 'product_created', entity: 'product', entityId: created.id, after: productSnapshot(created), at });
    return { ...created, saleUnits: [] };
  })();
}

// Guarda todo junto y audita solo lo que cambió, con el valor anterior y el nuevo (RD-33).
export function updateProduct(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const before = findProduct(db, args.id);
    const v = checkProduct(db, args, before);
    if (!v.allowsFraction) {
      const fractional = db
        .prepare('SELECT name FROM item_sale_units WHERE item_id = ? AND active = 1 AND factor_milli % ? != 0')
        .pluck()
        .get(before.id, QUANTITY_SCALE);
      if (fractional) {
        throw new UserError(
          `La unidad de venta ${fractional} equivale a una cantidad con decimales. Cambiarla o desactivarla antes de quitar la fracción.`,
          { field: 'allowsFraction' },
        );
      }
    }
    const same = ['code', 'name', 'categoryId', 'unitId', 'allowsFraction', 'tracksExpiry', 'costCents', 'priceCents'].every(
      (key) => v[key] === before[key],
    );
    if (same) return getProduct(db, { id: before.id });
    db.prepare(
      `UPDATE items SET code = ?, code_key = ?, name = ?, name_key = ?, category_id = ?, unit_id = ?, allows_fraction = ?,
         tracks_expiry = ?, cost_cents = ?, price_cents = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?`,
    ).run(
      v.code,
      itemKey(v.code),
      v.name,
      itemKey(v.name),
      v.categoryId,
      v.unitId,
      v.allowsFraction ? 1 : 0,
      v.tracksExpiry ? 1 : 0,
      v.costCents,
      v.priceCents,
      at.toISOString(),
      before.id,
    );
    const after = findProduct(db, before.id);
    const old = productSnapshot(before);
    const next = productSnapshot(after);
    const changed = Object.keys(next).filter((key) => old[key] !== next[key]);
    recordAudit(db, {
      actor,
      action: 'product_updated',
      entity: 'product',
      entityId: after.id,
      before: Object.fromEntries(changed.map((key) => [key, old[key]])),
      after: Object.fromEntries(changed.map((key) => [key, next[key]])),
      at,
    });
    return getProduct(db, { id: after.id });
  })();
}

// Desactivar no borra (RD-27): el producto deja de aparecer en la lista de activos y conserva su historial.
export function setProductActive(db, actor, args = {}, { now = () => new Date() } = {}) {
  const active = flag(args.active, 'active');
  const at = now();
  return db.transaction(() => {
    const before = findProduct(db, args.id);
    if (before.active !== active) {
      db.prepare('UPDATE items SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?').run(
        active ? 1 : 0,
        at.toISOString(),
        before.id,
      );
      recordAudit(db, {
        actor,
        action: active ? 'product_activated' : 'product_deactivated',
        entity: 'product',
        entityId: before.id,
        before: { active: before.active },
        after: { active },
        at,
      });
    }
    return getProduct(db, { id: before.id });
  })();
}

function checkSaleUnit(db, product, args, exceptId = null) {
  const name = textField(args.name, saleUnitNameProblem, 'name');
  if (itemKey(name) === itemKey(product.unitName)) {
    throw new UserError(`${product.unitName} ya es la unidad del producto. Escribir otro nombre, por ejemplo Saco de 100 libras.`, {
      field: 'name',
    });
  }
  const other = db
    .prepare('SELECT active FROM item_sale_units WHERE item_id = ? AND name_key = ? AND id IS NOT ?')
    .get(product.id, itemKey(name), exceptId);
  if (other) {
    throw new UserError(
      other.active
        ? 'El producto ya tiene una unidad de venta con ese nombre.'
        : 'El producto tiene una unidad de venta desactivada con ese nombre. Activarla en la lista.',
      { field: 'name' },
    );
  }
  const factor = args.factorMilli;
  if (factor === null || factor === undefined) throw new UserError('Ingresar a cuánto equivale.', { field: 'factorMilli' });
  if (!Number.isInteger(factor) || factor < 1) throw new UserError(QUANTITY_NOT_POSITIVE, { field: 'factorMilli' });
  if (factor > MAX_QUANTITY_MILLI) throw new UserError(QUANTITY_TOO_LARGE, { field: 'factorMilli' });
  if (!product.allowsFraction && factor % QUANTITY_SCALE !== 0) throw new UserError(FRACTION_FACTOR, { field: 'factorMilli' });
  const priceCents = money(args.priceCents, 'priceCents', { empty: 'Ingresar el precio.', zero: ZERO_PRICE });
  return { name, factorMilli: factor, priceCents };
}

export function createSaleUnit(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const product = findProduct(db, args.itemId);
    const v = checkSaleUnit(db, product, args);
    const id = db
      .prepare(
        `INSERT INTO item_sale_units (item_id, name, name_key, factor_milli, price_cents, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(product.id, v.name, itemKey(v.name), v.factorMilli, v.priceCents, ...insertAt(at)).lastInsertRowid;
    const created = findSaleUnit(db, Number(id));
    recordAudit(db, {
      actor,
      action: 'sale_unit_created',
      entity: 'product',
      entityId: product.id,
      after: saleUnitSnapshot(created),
      at,
    });
    return getProduct(db, { id: product.id });
  })();
}

export function updateSaleUnit(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const before = findSaleUnit(db, args.id);
    const product = findProduct(db, before.itemId);
    const v = checkSaleUnit(db, product, args, before.id);
    if (v.name !== before.name || v.factorMilli !== before.factorMilli || v.priceCents !== before.priceCents) {
      db.prepare(
        `UPDATE item_sale_units SET name = ?, name_key = ?, factor_milli = ?, price_cents = ?, updated_at = ?,
           change_count = change_count + 1 WHERE id = ?`,
      ).run(v.name, itemKey(v.name), v.factorMilli, v.priceCents, at.toISOString(), before.id);
      const old = saleUnitSnapshot(before);
      const next = saleUnitSnapshot(findSaleUnit(db, before.id));
      // El nombre va siempre: dice de qué unidad de venta se habla aunque no haya cambiado.
      const changed = Object.keys(next).filter((key) => key === 'saleUnitName' || old[key] !== next[key]);
      recordAudit(db, {
        actor,
        action: 'sale_unit_updated',
        entity: 'product',
        entityId: product.id,
        before: Object.fromEntries(changed.map((key) => [key, old[key]])),
        after: Object.fromEntries(changed.map((key) => [key, next[key]])),
        at,
      });
    }
    return getProduct(db, { id: product.id });
  })();
}

export function setSaleUnitActive(db, actor, args = {}, { now = () => new Date() } = {}) {
  const active = flag(args.active, 'active');
  const at = now();
  return db.transaction(() => {
    const before = findSaleUnit(db, args.id);
    const product = findProduct(db, before.itemId);
    if (before.active !== active) {
      if (active && !product.allowsFraction && before.factorMilli % QUANTITY_SCALE !== 0) throw new UserError(FRACTION_FACTOR);
      db.prepare('UPDATE item_sale_units SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?').run(
        active ? 1 : 0,
        at.toISOString(),
        before.id,
      );
      recordAudit(db, {
        actor,
        action: active ? 'sale_unit_activated' : 'sale_unit_deactivated',
        entity: 'product',
        entityId: product.id,
        before: { saleUnitName: before.name, active: before.active },
        after: { saleUnitName: before.name, active },
        at,
      });
    }
    return getProduct(db, { id: product.id });
  })();
}
