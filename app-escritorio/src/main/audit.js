import { UserError } from './errors.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { localDayEnd, localDayStart } from '../renderer/js/shared/dates.js';

// Acciones que quedan en la auditoría (RD-33). Las pantallas muestran el texto de cada una.
export const AUDIT_ACTIONS = {
  login: 'Inicio de sesión',
  login_failed: 'Intento fallido de inicio de sesión',
  login_locked: 'Intento con el usuario bloqueado',
  user_locked: 'Usuario bloqueado por intentos fallidos',
  logout: 'Cierre de sesión',
  session_expired: 'Sesión cerrada por inactividad',
  password_changed: 'Cambio de clave',
  user_created: 'Usuario creado',
  user_updated: 'Usuario cambiado',
  user_deactivated: 'Usuario desactivado',
  user_activated: 'Usuario activado',
  password_reset: 'Clave restablecida',
  settings_updated: 'Configuración de la sucursal cambiada',
  category_created: 'Categoría creada',
  category_updated: 'Categoría cambiada',
  category_deactivated: 'Categoría desactivada',
  category_activated: 'Categoría activada',
  unit_created: 'Unidad creada',
  unit_updated: 'Unidad cambiada',
  unit_deactivated: 'Unidad desactivada',
  unit_activated: 'Unidad activada',
  product_created: 'Producto creado',
  product_updated: 'Producto cambiado',
  product_deactivated: 'Producto desactivado',
  product_activated: 'Producto activado',
  sale_unit_created: 'Unidad de venta agregada',
  sale_unit_updated: 'Unidad de venta cambiada',
  sale_unit_deactivated: 'Unidad de venta desactivada',
  sale_unit_activated: 'Unidad de venta activada',
  service_created: 'Servicio creado',
  service_updated: 'Servicio cambiado',
  service_deactivated: 'Servicio desactivado',
  service_activated: 'Servicio activado',
  inventory_entry: 'Entrada de mercadería',
  inventory_adjustment: 'Ajuste de inventario',
  inventory_void: 'Anulación en el inventario',
  sale_discount: 'Descuento en una venta',
  sale_price_changed: 'Precio cambiado al cobrar',
  sale_without_stock: 'Venta sin existencia registrada',
  sale_voided: 'Venta anulada',
  sale_returned: 'Devolución de una venta',
  customer_created: 'Cliente creado',
  customer_updated: 'Cliente cambiado',
  customer_deactivated: 'Cliente desactivado',
  customer_activated: 'Cliente activado',
  credit_sale: 'Venta a crédito',
  credit_payment: 'Abono recibido',
  credit_payment_voided: 'Abono anulado',
  cash_opened: 'Apertura de caja',
  cash_withdrawal: 'Salida de efectivo para gastos',
  cash_withdrawal_voided: 'Salida de efectivo anulada',
  cash_closed: 'Cierre de caja',
  cash_reopened: 'Cierre de caja reabierto',
};

// Lo escrito como usuario que no cumple el formato puede ser una clave: no se guarda en ninguna tabla.
export const INVALID_USERNAME = '(usuario no válido)';

const json = (value) => (value === null || value === undefined ? null : JSON.stringify(value));

// actor es quien hizo la acción; sin actor (un intento con un nombre que no existe) se guarda el nombre escrito.
export function recordAudit(
  db,
  { actor = null, username = null, action, entity = null, entityId = null, before = null, after = null, at },
) {
  if (!Object.hasOwn(AUDIT_ACTIONS, action)) throw new TypeError(`Acción de auditoría desconocida: ${action}`);
  // Excepción a RD-33: el superadmin oculto no deja filas en la auditoría (plan, decisión 4).
  if (actor?.role === 'superadmin') return;
  const branch = db.prepare('SELECT branch_name FROM branch_settings WHERE id = 1').pluck().get();
  db.prepare(
    `INSERT INTO audit_log (occurred_at, user_id, username, branch_name, action, entity, entity_id, before_value, after_value)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    (at ?? new Date()).toISOString(),
    actor?.id ?? null,
    actor?.username ?? username,
    branch ?? null,
    action,
    entity,
    entityId === null ? null : String(entityId),
    json(before),
    json(after),
  );
}

const AUDIT_LIST_SQL = `
  FROM audit_log a
  LEFT JOIN users u ON u.id = a.user_id
  LEFT JOIN users target ON a.entity = 'user' AND target.id = CAST(a.entity_id AS INTEGER)
  LEFT JOIN categories category ON a.entity = 'category' AND category.id = CAST(a.entity_id AS INTEGER)
  LEFT JOIN units unit ON a.entity = 'unit' AND unit.id = CAST(a.entity_id AS INTEGER)
  LEFT JOIN items item ON a.entity IN ('product', 'service') AND item.id = CAST(a.entity_id AS INTEGER)
  LEFT JOIN customers customer ON a.entity = 'customer' AND customer.id = CAST(a.entity_id AS INTEGER)`;

function parseJson(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Consulta de la auditoría para la pantalla (RD-33), con paginación y filtros por persona, acción y fechas locales.
export function listAudit(db, args = {}) {
  const where = ["(u.role IS NULL OR u.role != 'superadmin')"];
  const params = [];
  if (args.userId !== undefined && args.userId !== null) {
    if (!Number.isSafeInteger(args.userId)) throw new UserError('Seleccionar una persona de la lista.', { field: 'userId' });
    where.push('a.user_id = ?');
    params.push(args.userId);
  }
  if (args.action !== undefined && args.action !== null) {
    if (!Object.hasOwn(AUDIT_ACTIONS, args.action)) throw new UserError('Seleccionar una acción de la lista.', { field: 'action' });
    where.push('a.action = ?');
    params.push(args.action);
  }
  const from = args.from ? localDayStart(args.from) : null;
  const to = args.to ? localDayEnd(args.to) : null;
  if (args.from && !from) throw new UserError('Escribir la fecha Desde como aaaa-mm-dd.', { field: 'from' });
  if (args.to && !to) throw new UserError('Escribir la fecha Hasta como aaaa-mm-dd.', { field: 'to' });
  if (from && to && from >= to) throw new UserError('La fecha Hasta tiene que ser igual o posterior a Desde.', { field: 'to' });
  if (from) {
    where.push('a.occurred_at >= ?');
    params.push(from.toISOString());
  }
  if (to) {
    where.push('a.occurred_at < ?');
    params.push(to.toISOString());
  }
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) ${AUDIT_LIST_SQL} WHERE ${whereSql}`)
    .pluck()
    .get(...params);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT a.*, u.full_name AS user_full_name, target.id AS target_id,
         coalesce(target.full_name, category.name, unit.name, item.name, customer.name) AS target_full_name
       ${AUDIT_LIST_SQL} WHERE ${whereSql} ORDER BY a.occurred_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, info.pageSize, info.offset);
  const hidden = db.prepare("SELECT username FROM users WHERE role = 'superadmin'").pluck().get();
  // El nombre del superadmin escrito en un intento fallido revelaría que existe: se ve como un usuario no válido.
  const typed = (username) => (username === hidden ? INVALID_USERNAME : username);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurred_at,
      userId: r.user_id,
      userName: r.user_full_name,
      typedUsername: r.user_id === null ? typed(r.username) : null,
      action: r.action,
      actionLabel: AUDIT_ACTIONS[r.action],
      entity: r.entity,
      targetId: r.target_id,
      targetName: r.target_full_name,
      before: parseJson(r.before_value),
      after: parseJson(r.after_value),
    })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

// Opciones de los filtros: personas que pueden aparecer (nunca el superadmin) y acciones.
export function auditFilterOptions(db) {
  return {
    users: db
      .prepare("SELECT id, full_name, username, active FROM users WHERE role != 'superadmin' ORDER BY full_name COLLATE NOCASE, id")
      .all()
      .map((r) => ({ id: r.id, fullName: r.full_name, username: r.username, active: r.active === 1 })),
    actions: Object.entries(AUDIT_ACTIONS).map(([value, label]) => ({ value, label })),
  };
}
