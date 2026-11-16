import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { checkId, flag, likePattern, money, rejectDuplicateCode, SEARCH_MAX, STATUSES, textField } from './items.js';
import { pageInfo, validPageSize } from '../renderer/js/shared/pagination.js';
import { codeProblem, itemKey, nameProblem, ZERO_PRICE } from '../renderer/js/shared/items.js';

const SERVICE_MISSING = 'No se encontró el servicio. Volver a cargar la lista de servicios.';

const fromRow = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  priceCents: row.price_cents,
  active: row.active === 1,
});

const LIST_ORDER = 'active DESC, name_key, id';

const snapshot = (s) => ({ code: s.code, name: s.name, priceCents: s.priceCents });

function findService(db, id) {
  const row = db.prepare("SELECT * FROM items WHERE id = ? AND kind = 'service'").get(checkId(id, SERVICE_MISSING));
  if (!row) throw new UserError(SERVICE_MISSING);
  return fromRow(row);
}

function checkService(db, args, exceptId = null) {
  const values = {
    code: textField(args.code, codeProblem, 'code'),
    name: textField(args.name, nameProblem, 'name'),
    priceCents: money(args.priceCents, 'priceCents', { empty: 'Ingresar el precio sugerido.', zero: ZERO_PRICE }),
  };
  rejectDuplicateCode(db, values.code, exceptId);
  return values;
}

// Lista de servicios con búsqueda por nombre o código, filtro por estado y paginación (RD-18). Con showId devuelve
// la página donde está ese servicio, para mostrar el recién creado.
export function listServices(db, args = {}) {
  const status = STATUSES.includes(args.status) ? args.status : 'active';
  const search = typeof args.search === 'string' ? args.search.trim().slice(0, SEARCH_MAX) : '';
  const where = ["kind = 'service'"];
  const params = [];
  if (status !== 'all') {
    where.push('active = ?');
    params.push(status === 'active' ? 1 : 0);
  }
  if (search) {
    where.push("(name_key LIKE ? ESCAPE '\\' OR code_key LIKE ? ESCAPE '\\')");
    params.push(likePattern(search), likePattern(search));
  }
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) FROM items WHERE ${whereSql}`)
    .pluck()
    .get(...params);
  const position = Number.isSafeInteger(args.showId)
    ? db
        .prepare(
          `SELECT position FROM (SELECT id, row_number() OVER (ORDER BY ${LIST_ORDER}) - 1 AS position FROM items WHERE ${whereSql})
           WHERE id = ?`,
        )
        .pluck()
        .get(...params, args.showId)
    : undefined;
  const page = position === undefined ? args.page : Math.floor(position / validPageSize(args.pageSize)) + 1;
  const info = pageInfo({ total, page, pageSize: args.pageSize });
  const rows = db
    .prepare(`SELECT * FROM items WHERE ${whereSql} ORDER BY ${LIST_ORDER} LIMIT ? OFFSET ?`)
    .all(...params, info.pageSize, info.offset);
  return { rows: rows.map(fromRow), total: info.total, page: info.page, pageSize: info.pageSize };
}

export function createService(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const v = checkService(db, args);
    const id = db
      .prepare(
        `INSERT INTO items (kind, code, code_key, name, name_key, price_cents, created_at, updated_at)
         VALUES ('service', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(v.code, itemKey(v.code), v.name, itemKey(v.name), v.priceCents, at.toISOString(), at.toISOString()).lastInsertRowid;
    const created = findService(db, Number(id));
    recordAudit(db, { actor, action: 'service_created', entity: 'service', entityId: created.id, after: snapshot(created), at });
    return created;
  })();
}

// Audita solo lo que cambió, con el valor anterior y el nuevo (RD-33). Sin cambios no guarda ni audita.
export function updateService(db, actor, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  return db.transaction(() => {
    const before = findService(db, args.id);
    const v = checkService(db, args, before.id);
    const old = snapshot(before);
    const changed = Object.keys(old).filter((key) => old[key] !== v[key]);
    if (!changed.length) return before;
    db.prepare(
      `UPDATE items SET code = ?, code_key = ?, name = ?, name_key = ?, price_cents = ?, updated_at = ?,
         change_count = change_count + 1 WHERE id = ?`,
    ).run(v.code, itemKey(v.code), v.name, itemKey(v.name), v.priceCents, at.toISOString(), before.id);
    recordAudit(db, {
      actor,
      action: 'service_updated',
      entity: 'service',
      entityId: before.id,
      before: Object.fromEntries(changed.map((key) => [key, old[key]])),
      after: Object.fromEntries(changed.map((key) => [key, v[key]])),
      at,
    });
    return findService(db, before.id);
  })();
}

// Desactivar no borra (RD-27): el servicio deja de ofrecerse y conserva su historial.
export function setServiceActive(db, actor, args = {}, { now = () => new Date() } = {}) {
  const active = flag(args.active, 'active');
  const at = now();
  return db.transaction(() => {
    const before = findService(db, args.id);
    if (before.active === active) return before;
    db.prepare('UPDATE items SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?').run(
      active ? 1 : 0,
      at.toISOString(),
      before.id,
    );
    recordAudit(db, {
      actor,
      action: active ? 'service_activated' : 'service_deactivated',
      entity: 'service',
      entityId: before.id,
      before: { active: before.active },
      after: { active },
      at,
    });
    return findService(db, before.id);
  })();
}
