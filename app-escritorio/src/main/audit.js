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
};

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
