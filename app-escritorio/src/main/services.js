import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { checkId, flag, itemFilter, ITEM_ORDER, money, rejectDuplicateCode, textField } from './items.js';
import { pageOf } from './list-page.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { codeProblem, itemKey, nameProblem, ZERO_PRICE } from '../renderer/js/shared/items.js';

const SERVICE_MISSING = 'No se encontró el servicio. Volver a cargar la lista de servicios.';

const fromRow = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  priceCents: row.price_cents,
  active: row.active === 1,
});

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
// la página donde está ese servicio, si los filtros lo dejan ver. anyService dice si hay alguno, aunque no se muestre.
export function listServices(db, args = {}) {
  const { where, params } = itemFilter('service', args);
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) FROM items i WHERE ${whereSql}`)
    .pluck()
    .get(...params);
  const page =
    pageOf(db, { from: 'items i', where: whereSql, params, order: ITEM_ORDER, id: args.showId, pageSize: args.pageSize }) ?? args.page;
  const info = pageInfo({ total, page, pageSize: args.pageSize });
  const rows = db
    .prepare(`SELECT i.* FROM items i WHERE ${whereSql} ORDER BY ${ITEM_ORDER} LIMIT ? OFFSET ?`)
    .all(...params, info.pageSize, info.offset);
  const anyService = total > 0 || Boolean(db.prepare("SELECT 1 FROM items WHERE kind = 'service' LIMIT 1").get());
  return { rows: rows.map(fromRow), total: info.total, page: info.page, pageSize: info.pageSize, anyService };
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
