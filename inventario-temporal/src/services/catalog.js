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

// Las activas para elegir, y las desactivadas que todavía usa algún producto activo, para filtrar el inventario
// y mostrar la categoría de esos productos sin conexión.
export async function listCategories(db) {
  const { rows } = await db.query(
    `SELECT c.id, c.name, c.active FROM categories c
      WHERE c.active OR EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.active)
      ORDER BY c.active DESC, lower(c.name)`,
  );
  return rows;
}

// Compara sin mayúsculas ni tildes, igual que el índice de units: «galon» y «Galón» son la misma.
const FOLD = (expr) => `translate(lower(${expr}), 'áéíóúüÁÉÍÓÚÜ', 'aeiouuaeiouu')`;

// El mensaje depende de si la que ya existe está desactivada y de si se está agregando o renombrando.
function duplicateMessage(noun, { inactive = false, renaming = false } = {}) {
  if (inactive)
    return `Ya existe una ${noun} desactivada con ese nombre. Activarla en la tabla de ${noun === 'unidad' ? 'unidades' : 'categorías'}.`;
  if (renaming) return `Ya existe otra ${noun} con ese nombre. Escribir un nombre distinto.`;
  return `Ya existe una ${noun} con ese nombre. Elegirla en la lista al crear el producto.`;
}

// `exceptId` deja fuera el registro que se está renombrando.
async function rejectSimilar(db, table, noun, name, exceptId = null) {
  const { rows } = await db.query(
    `SELECT active FROM ${table} WHERE ${FOLD('name')} = ${FOLD('$1')} AND id IS DISTINCT FROM $2 ORDER BY active DESC LIMIT 1`,
    [name, exceptId],
  );
  if (rows.length) throw new ValidationError({ name: duplicateMessage(noun, { inactive: !rows[0].active, renaming: exceptId !== null }) });
}

// Lista para administrar: activas primero, con cuántos productos activos la usan en todas las sucursales.
// Los productos guardan la categoría por id y la unidad por nombre.
function catalogPage(db, table, productMatch, paging) {
  return queryPage(
    db,
    `SELECT t.id, t.name, t.active,
            (SELECT count(*) FROM products p WHERE ${productMatch} AND p.active) AS products,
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
  return catalogPage(db, 'categories', 'p.category_id = t.id', paging);
}

export function listUnitsPage(db, paging) {
  return catalogPage(db, 'units', 'p.unit = t.name', paging);
}

// Cambia solo lo que llega: un Desactivar abierto antes no deshace un cambio de nombre hecho por otra persona,
// ni un cambio de nombre vuelve a activar. Si nada cambia, no se guarda ni se audita.
async function updateCatalogRow(db, { table, noun, missing, id, input, normalize = (name) => name }) {
  if (!isUuid(id)) throw new HttpError(404, missing);
  const { rows: locked } = await db.query(`SELECT id, name, active FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  const before = locked[0];
  if (!before) throw new HttpError(404, missing);
  const name = input.name === undefined ? before.name : normalize(validateName(input, noun));
  const active = input.active === undefined ? before.active : input.active !== false;
  if (name === before.name && active === before.active) return { before, after: before, changed: false };
  if (name !== before.name) await rejectSimilar(db, table, noun, name, id);
  try {
    const { rows } = await db.query(`UPDATE ${table} SET name = $2, active = $3 WHERE id = $1 RETURNING id, name, active`, [
      id,
      name,
      active,
    ]);
    return { before, after: rows[0], changed: true };
  } catch (error) {
    rethrowDuplicate(error, duplicateMessage(noun, { renaming: true }));
  }
}

// Desactivar no borra (RD-27): los productos que la usan la conservan, pero ya no se elige para otros.
export async function updateCategory(db, actor, id, input) {
  const { before, after, changed } = await updateCatalogRow(db, {
    table: 'categories',
    noun: 'categoría',
    missing: 'La categoría no existe.',
    id,
    input,
  });
  if (changed) await audit(db, { userId: actor.id, action: 'category_updated', entity: 'category', entityId: id, before, after });
  return after;
}

export async function createCategory(db, actor, input) {
  const name = validateName(input, 'categoría');
  await rejectSimilar(db, 'categories', 'categoría', name);
  try {
    const { rows } = await db.query('INSERT INTO categories (name) VALUES ($1) RETURNING id, name', [name]);
    await audit(db, { userId: actor.id, action: 'category_created', entity: 'category', entityId: rows[0].id, after: rows[0] });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, duplicateMessage('categoría'));
  }
}

// Los productos guardan el nombre de la unidad, así que al renombrarla se cambia también en ellos,
// en todas las sucursales y en la misma transacción.
export async function updateUnit(db, actor, id, input) {
  const { before, after, changed } = await updateCatalogRow(db, {
    table: 'units',
    noun: 'unidad',
    missing: 'La unidad no existe.',
    id,
    input,
    normalize: (name) => name.toLocaleLowerCase('es'),
  });
  if (!changed) return after;
  const renamed =
    after.name === before.name
      ? 0
      : (await db.query('UPDATE products SET unit = $2, updated_at = now() WHERE unit = $1', [before.name, after.name])).rowCount;
  await audit(db, {
    userId: actor.id,
    action: 'unit_updated',
    entity: 'unit',
    entityId: id,
    before,
    after: { ...after, productsRenamed: renamed },
  });
  return after;
}

// Bloquea la unidad elegida mientras se guarda el producto: un cambio de nombre de esa unidad espera a que
// termine y también lo renombra, o el producto ve el nombre nuevo y pide elegir otra vez la unidad.
export async function lockUnit(db, name) {
  if (typeof name === 'string') await db.query('SELECT 1 FROM units WHERE name = $1 FOR SHARE', [name]);
}

// Solo los nombres: los productos guardan el nombre de la unidad.
export async function listUnits(db) {
  const { rows } = await db.query('SELECT name FROM units WHERE active ORDER BY lower(name)');
  return rows.map((r) => r.name);
}

// En minúscula y en singular, como las demás: la cantidad se muestra «2 galones».
export async function createUnit(db, actor, input) {
  const name = validateName(input, 'unidad').toLocaleLowerCase('es');
  await rejectSimilar(db, 'units', 'unidad', name);
  try {
    const { rows } = await db.query('INSERT INTO units (name) VALUES ($1) RETURNING id, name', [name]);
    await audit(db, { userId: actor.id, action: 'unit_created', entity: 'unit', entityId: rows[0].id, after: rows[0] });
    return rows[0];
  } catch (error) {
    rethrowDuplicate(error, duplicateMessage('unidad'));
  }
}
