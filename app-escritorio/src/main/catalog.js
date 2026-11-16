import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { pageInfo, validPageSize } from '../renderer/js/shared/pagination.js';
import { catalogKey, catalogNameProblem, cleanCatalogName, duplicateMessage } from '../renderer/js/shared/catalog.js';

// Tabla y textos de cada catálogo. Los nombres de tabla son fijos: nunca llegan de la pantalla al SQL.
const KINDS = {
  category: { table: 'categories', column: 'category_id', missing: 'No se encontró la categoría. Volver a cargar la lista.' },
  unit: { table: 'units', column: 'unit_id', missing: 'No se encontró la unidad. Volver a cargar la lista.' },
};

const fromRow = (row) => ({ id: row.id, name: row.name, active: row.active === 1 });
const snapshot = (row) => ({ name: row.name, active: row.active });

function checkName(kind, value) {
  const problem = catalogNameProblem(kind, value);
  if (problem) throw new UserError(problem, { field: 'name' });
  return cleanCatalogName(kind, value);
}

function find(db, kind, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new UserError(KINDS[kind].missing);
  const row = db.prepare(`SELECT * FROM ${KINDS[kind].table} WHERE id = ?`).get(id);
  if (!row) throw new UserError(KINDS[kind].missing);
  return fromRow(row);
}

// exceptId deja fuera el registro al que se le cambia el nombre.
function rejectSimilar(db, kind, name, exceptId = null) {
  const other = db.prepare(`SELECT active FROM ${KINDS[kind].table} WHERE name_key = ? AND id IS NOT ?`).get(catalogKey(name), exceptId);
  if (other) throw new UserError(duplicateMessage(kind, { inactive: other.active === 0, renaming: exceptId !== null }), { field: 'name' });
}

// Activas primero y por nombre. name_key guarda la ñ tal cual, que en bytes va después de la z; para ordenar se
// cambia por una n seguida de un carácter mayor que cualquier letra, y así queda entre la n y la o.
export const LIST_ORDER = "active DESC, replace(name_key, 'ñ', 'n' || char(127)), id";

// Lugar de ese registro en la lista, desde 0; null si no existe.
function positionOf(db, table, id) {
  if (!Number.isSafeInteger(id)) return null;
  const sql = `SELECT position FROM (SELECT id, row_number() OVER (ORDER BY ${LIST_ORDER}) - 1 AS position FROM ${table}) WHERE id = ?`;
  return db.prepare(sql).pluck().get(id) ?? null;
}

// Lista para administrar, con paginación (RD-18) y cuántos productos activos usan cada registro. Con showId devuelve la página donde está ese registro, para
// mostrar el recién agregado.
export function listCatalog(db, kind, args = {}) {
  const { table, column } = KINDS[kind];
  const total = db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  const position = positionOf(db, table, args.showId);
  const page = position === null ? args.page : Math.floor(position / validPageSize(args.pageSize)) + 1;
  const info = pageInfo({ total, page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT t.*, (SELECT count(*) FROM items i WHERE i.${column} = t.id AND i.active = 1) AS products
       FROM ${table} t ORDER BY ${LIST_ORDER} LIMIT ? OFFSET ?`,
    )
    .all(info.pageSize, info.offset);
  return {
    rows: rows.map((row) => ({ ...fromRow(row), products: row.products })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

export function createCatalogEntry(db, kind, actor, args = {}, { now = () => new Date() } = {}) {
  const name = checkName(kind, args.name);
  const at = now();
  return db.transaction(() => {
    rejectSimilar(db, kind, name);
    const id = db
      .prepare(`INSERT INTO ${KINDS[kind].table} (name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?)`)
      .run(name, catalogKey(name), at.toISOString(), at.toISOString()).lastInsertRowid;
    const created = find(db, kind, Number(id));
    recordAudit(db, { actor, action: `${kind}_created`, entity: kind, entityId: created.id, after: snapshot(created), at });
    return created;
  })();
}

// Cambiar el nombre no cambia los productos: guardan la categoría y la unidad por su número.
export function renameCatalogEntry(db, kind, actor, args = {}, { now = () => new Date() } = {}) {
  const name = checkName(kind, args.name);
  const at = now();
  return db.transaction(() => {
    const before = find(db, kind, args.id);
    if (before.name === name) return before;
    rejectSimilar(db, kind, name, before.id);
    db.prepare(`UPDATE ${KINDS[kind].table} SET name = ?, name_key = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?`).run(
      name,
      catalogKey(name),
      at.toISOString(),
      before.id,
    );
    const after = find(db, kind, before.id);
    recordAudit(db, {
      actor,
      action: `${kind}_updated`,
      entity: kind,
      entityId: after.id,
      before: snapshot(before),
      after: snapshot(after),
      at,
    });
    return after;
  })();
}

// Desactivar no borra (RD-27): lo que ya la usa la conserva, pero ya no se elige para otros productos.
export function setCatalogEntryActive(db, kind, actor, args = {}, { now = () => new Date() } = {}) {
  if (typeof args.active !== 'boolean') throw new TypeError('active tiene que ser verdadero o falso');
  const at = now();
  return db.transaction(() => {
    const before = find(db, kind, args.id);
    if (before.active === args.active) return before;
    db.prepare(`UPDATE ${KINDS[kind].table} SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?`).run(
      args.active ? 1 : 0,
      at.toISOString(),
      before.id,
    );
    const after = find(db, kind, before.id);
    recordAudit(db, {
      actor,
      action: `${kind}_${args.active ? 'activated' : 'deactivated'}`,
      entity: kind,
      entityId: after.id,
      before: snapshot(before),
      after: snapshot(after),
      at,
    });
    return after;
  })();
}
