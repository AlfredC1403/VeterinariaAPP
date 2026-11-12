import { HttpError } from '../http/http.js';
import { ValidationError, cleanText, isUuid } from '../domain/validation.js';
import { parseQuantity, quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { queryPage } from './paging.js';
import { audit } from './audit.js';

export async function getSettings(db) {
  const { rows } = await db.query('SELECT key, value FROM settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    expiryYellowDays: Number(map.expiry_yellow_days),
    expiryRedDays: Number(map.expiry_red_days),
    lowStockMin: quantityFromDb(map.low_stock_min),
  };
}

function parseDays(value, field, fields) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 365) {
    fields[field] = 'Ingresar un número entero de días entre 1 y 365.';
  }
  return n;
}

export async function updateSettings(db, actor, input) {
  const fields = {};
  const yellow = parseDays(input.expiryYellowDays, 'expiryYellowDays', fields);
  const red = parseDays(input.expiryRedDays, 'expiryRedDays', fields);
  if (!fields.expiryYellowDays && !fields.expiryRedDays && red >= yellow) {
    fields.expiryRedDays = 'Los días del aviso rojo tienen que ser menos que los del amarillo.';
  }
  const min = parseQuantity(input.lowStockMin, { allowZero: true });
  if (!min.ok) fields.lowStockMin = min.error;
  if (Object.keys(fields).length) throw new ValidationError(fields);
  const before = await getSettings(db);
  await db.query(
    `UPDATE settings SET value = v.value::jsonb, updated_at = now()
       FROM (VALUES ('expiry_yellow_days', $1), ('expiry_red_days', $2), ('low_stock_min', $3)) AS v(key, value)
      WHERE settings.key = v.key`,
    [JSON.stringify(yellow), JSON.stringify(red), JSON.stringify(quantityToDb(min.value))],
  );
  const after = await getSettings(db);
  await audit(db, { userId: actor.id, action: 'settings_updated', entity: 'settings', before, after });
  return after;
}

export async function listBranches(db) {
  const { rows } = await db.query('SELECT id, name, active FROM branches WHERE active ORDER BY lower(name)');
  return rows;
}

export function listBranchesPage(db, paging) {
  return queryPage(
    db,
    `SELECT id, name, active, count(*) OVER () AS total FROM branches ORDER BY lower(name), id LIMIT $1 OFFSET $2`,
    [],
    paging,
    ({ id, name, active }) => ({ id, name, active }),
  );
}

export async function requireBranch(db, branchId) {
  if (!isUuid(branchId)) throw new HttpError(400, 'Seleccionar una sucursal.', { code: 'branch_required' });
  const { rows } = await db.query('SELECT id, name, active FROM branches WHERE id = $1', [branchId]);
  if (!rows[0] || !rows[0].active) throw new HttpError(404, 'La sucursal no existe o está desactivada.');
  return rows[0];
}

function validateName(input, label) {
  const name = cleanText(input.name, 200);
  if (!name) throw new ValidationError({ name: `Ingresar el nombre de la ${label}.` });
  if (name.length > 60) throw new ValidationError({ name: 'El nombre admite hasta 60 caracteres.' });
  return name;
}

function rethrowDuplicate(error, message) {
  if (error.code === '23505') throw new ValidationError({ name: message });
  throw error;
}

export async function createBranch(db, actor, input) {
  const name = validateName(input, 'sucursal');
  try {
    const { rows } = await db.query('INSERT INTO branches (name) VALUES ($1) RETURNING id, name, active', [name]);
    await audit(db, {
      userId: actor.id,
      branchId: rows[0].id,
      action: 'branch_created',
      entity: 'branch',
      entityId: rows[0].id,
      after: rows[0],
    });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, 'Ya existe una sucursal con ese nombre.');
  }
}

export async function updateBranch(db, actor, id, input) {
  if (!isUuid(id)) throw new HttpError(404, 'La sucursal no existe.');
  const name = validateName(input, 'sucursal');
  const active = input.active !== false;
  const before = (await db.query('SELECT id, name, active FROM branches WHERE id = $1', [id])).rows[0];
  if (!before) throw new HttpError(404, 'La sucursal no existe.');
  try {
    const { rows } = await db.query('UPDATE branches SET name = $2, active = $3 WHERE id = $1 RETURNING id, name, active', [
      id,
      name,
      active,
    ]);
    await audit(db, { userId: actor.id, branchId: id, action: 'branch_updated', entity: 'branch', entityId: id, before, after: rows[0] });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, 'Ya existe una sucursal con ese nombre.');
  }
}

export async function listCategories(db) {
  const { rows } = await db.query('SELECT id, name FROM categories WHERE active ORDER BY lower(name)');
  return rows;
}

// Compara sin mayúsculas ni tildes, igual que el índice de units: «galon» y «Galón» son la misma.
const FOLD = (expr) => `translate(lower(${expr}), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuaeiouu')`;
const DUPLICATE_CATEGORY = 'Ya existe una categoría con ese nombre. Elegirla en la lista al crear el producto.';
const DUPLICATE_UNIT = 'Ya existe una unidad con ese nombre. Elegirla en la lista al crear el producto.';

// `exceptId` deja fuera el registro que se está renombrando.
async function rejectSimilar(db, table, name, message, exceptId = null) {
  const { rows } = await db.query(`SELECT 1 FROM ${table} WHERE ${FOLD('name')} = ${FOLD('$1')} AND id IS DISTINCT FROM $2`, [
    name,
    exceptId,
  ]);
  if (rows.length) throw new ValidationError({ name: message });
}

// Lista para administrar: activas primero, con cuántos productos activos la usan en todas las sucursales.
function catalogPage(db, table, productColumn, paging) {
  return queryPage(
    db,
    `SELECT t.id, t.name, t.active,
            (SELECT count(*) FROM products p WHERE p.${productColumn} = t.${productColumn === 'unit' ? 'name' : 'id'} AND p.active) AS products,
            count(*) OVER () AS total
       FROM ${table} t
      ORDER BY t.active DESC, lower(t.name), t.id
      LIMIT $1 OFFSET $2`,
    [],
    paging,
    (r) => ({ id: r.id, name: r.name, active: r.active, products: Number(r.products) }),
  );
}

export function listCategoriesPage(db, paging) {
  return catalogPage(db, 'categories', 'category_id', paging);
}

export function listUnitsPage(db, paging) {
  return catalogPage(db, 'units', 'unit', paging);
}

async function lockCatalogRow(db, table, id, missing) {
  if (!isUuid(id)) throw new HttpError(404, missing);
  const { rows } = await db.query(`SELECT id, name, active FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new HttpError(404, missing);
  return rows[0];
}

// Desactivar no borra (RD-27): los productos que la usan la conservan, pero ya no se elige para otros.
export async function updateCategory(db, actor, id, input) {
  const before = await lockCatalogRow(db, 'categories', id, 'La categoría no existe.');
  const name = validateName(input, 'categoría');
  await rejectSimilar(db, 'categories', name, DUPLICATE_CATEGORY, id);
  const { rows } = await db.query('UPDATE categories SET name = $2, active = $3 WHERE id = $1 RETURNING id, name, active', [
    id,
    name,
    input.active !== false,
  ]);
  await audit(db, { userId: actor.id, action: 'category_updated', entity: 'category', entityId: id, before, after: rows[0] });
  return rows[0];
}

export async function createCategory(db, actor, input) {
  const name = validateName(input, 'categoría');
  await rejectSimilar(db, 'categories', name, DUPLICATE_CATEGORY);
  try {
    const { rows } = await db.query('INSERT INTO categories (name) VALUES ($1) RETURNING id, name', [name]);
    await audit(db, { userId: actor.id, action: 'category_created', entity: 'category', entityId: rows[0].id, after: rows[0] });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, DUPLICATE_CATEGORY);
  }
}

// Los productos guardan el nombre de la unidad, así que al renombrarla se cambia también en ellos,
// en todas las sucursales y en la misma transacción.
export async function updateUnit(db, actor, id, input) {
  const before = await lockCatalogRow(db, 'units', id, 'La unidad no existe.');
  const name = validateName(input, 'unidad').toLocaleLowerCase('es');
  await rejectSimilar(db, 'units', name, DUPLICATE_UNIT, id);
  const { rows } = await db.query('UPDATE units SET name = $2, active = $3 WHERE id = $1 RETURNING id, name, active', [
    id,
    name,
    input.active !== false,
  ]);
  const renamed =
    name === before.name ? 0 : (await db.query('UPDATE products SET unit = $2 WHERE unit = $1', [before.name, name])).rowCount;
  await audit(db, {
    userId: actor.id,
    action: 'unit_updated',
    entity: 'unit',
    entityId: id,
    before,
    after: { ...rows[0], productsRenamed: renamed },
  });
  return rows[0];
}

// Solo los nombres: los productos guardan el nombre de la unidad.
export async function listUnits(db) {
  const { rows } = await db.query('SELECT name FROM units WHERE active ORDER BY lower(name)');
  return rows.map((r) => r.name);
}

// En minúscula y en singular, como las demás: la cantidad se muestra «2 galones».
export async function createUnit(db, actor, input) {
  const name = validateName(input, 'unidad').toLocaleLowerCase('es');
  await rejectSimilar(db, 'units', name, DUPLICATE_UNIT);
  try {
    const { rows } = await db.query('INSERT INTO units (name) VALUES ($1) RETURNING id, name', [name]);
    await audit(db, { userId: actor.id, action: 'unit_created', entity: 'unit', entityId: rows[0].id, after: rows[0] });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, DUPLICATE_UNIT);
  }
}
