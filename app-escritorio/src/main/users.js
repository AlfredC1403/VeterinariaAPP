import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { hashPassword } from './auth/password.js';
import { passwordProblem } from '../renderer/js/shared/passwords.js';
import { checkFullName, checkUsername, userFromRow, VISIBLE_ROLES } from './auth/users-data.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';

const NOT_FOUND = 'No se encontró el usuario. Volver a cargar la lista.';
const STATUSES = ['active', 'inactive', 'all'];

// Lo que la auditoría guarda de un usuario: nunca la clave.
const snapshot = (u) => ({ username: u.username, fullName: u.fullName, role: u.role, active: u.active });

function checkRole(value) {
  if (!VISIBLE_ROLES.includes(value)) throw new UserError('Seleccionar el puesto.', { field: 'role' });
  return value;
}

function checkId(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new UserError(NOT_FOUND);
  return value;
}

// El superadmin y el usuario técnico sin clave no existen para esta pantalla: ni se listan ni se pueden cambiar.
function visibleUser(db, id) {
  const row = db.prepare('SELECT * FROM users WHERE id = ? AND role IN (?, ?)').get(checkId(id), ...VISIBLE_ROLES);
  if (!row) throw new UserError(NOT_FOUND);
  return userFromRow(row);
}

function activeAdmins(db) {
  return db.prepare("SELECT count(*) FROM users WHERE role = 'administrador' AND active = 1").pluck().get();
}

const LIKE_ESCAPE = /[\\%_]/g;

export function listUsers(db, args = {}, { now = () => new Date() } = {}) {
  const status = STATUSES.includes(args.status) ? args.status : 'active';
  const search = typeof args.search === 'string' ? args.search.trim().slice(0, 80) : '';
  const where = ['u.role IN (?, ?)'];
  const params = [...VISIBLE_ROLES];
  if (status !== 'all') {
    where.push('u.active = ?');
    params.push(status === 'active' ? 1 : 0);
  }
  if (search) {
    where.push("(u.username LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')");
    const pattern = `%${search.replace(LIKE_ESCAPE, (c) => `\\${c}`)}%`;
    params.push(pattern, pattern);
  }
  const whereSql = where.join(' AND ');
  const total = db
    .prepare(`SELECT count(*) FROM users u WHERE ${whereSql}`)
    .pluck()
    .get(...params);
  const info = pageInfo({ total, page: args.page, pageSize: args.pageSize });
  const rows = db
    .prepare(
      `SELECT u.*, a.locked_until FROM users u LEFT JOIN login_attempts a ON a.username = u.username
        WHERE ${whereSql} ORDER BY u.active DESC, u.full_name COLLATE NOCASE, u.id LIMIT ? OFFSET ?`,
    )
    .all(...params, info.pageSize, info.offset);
  const nowIso = now().toISOString();
  return {
    rows: rows.map((row) => ({ ...userFromRow(row), lockedUntil: row.locked_until > nowIso ? row.locked_until : null })),
    total: info.total,
    page: info.page,
    pageSize: info.pageSize,
  };
}

function uniqueUsername(error) {
  if (error?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return new UserError('Ya existe un usuario con ese nombre. Elegir otro.', { field: 'username' });
  }
  return error;
}

export async function createUser(db, actor, args = {}, { now = () => new Date() } = {}) {
  const fullName = checkFullName(args.fullName);
  const username = checkUsername(args.username);
  const role = checkRole(args.role);
  const problem = passwordProblem(args.password);
  if (problem) throw new UserError(problem, { field: 'password' });
  const hash = await hashPassword(args.password);
  const at = now();
  return db.transaction(() => {
    let id;
    try {
      id = db
        .prepare(
          `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(username, fullName, role, hash, at.toISOString(), at.toISOString()).lastInsertRowid;
    } catch (error) {
      throw uniqueUsername(error);
    }
    // Intentos fallidos que hubo con ese nombre antes de existir no pasan al usuario nuevo.
    db.prepare('DELETE FROM login_attempts WHERE username = ?').run(username);
    const created = visibleUser(db, Number(id));
    recordAudit(db, { actor, action: 'user_created', entity: 'user', entityId: created.id, after: snapshot(created), at });
    return created;
  })();
}

export function updateUser(db, actor, args = {}, { now = () => new Date() } = {}) {
  const fullName = checkFullName(args.fullName);
  const username = checkUsername(args.username);
  const role = checkRole(args.role);
  const at = now();
  return db.transaction(() => {
    const before = visibleUser(db, args.id);
    if (before.id === actor.id && role !== before.role) {
      throw new UserError('El propio puesto no se puede cambiar. Otro administrador puede hacerlo.', { field: 'role' });
    }
    if (before.role === 'administrador' && role !== 'administrador' && before.active && activeAdmins(db) <= 1) {
      throw new UserError('Tiene que quedar al menos un administrador activo.', { field: 'role' });
    }
    if (before.username === username && before.fullName === fullName && before.role === role) return before;
    try {
      db.prepare(
        'UPDATE users SET username = ?, full_name = ?, role = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?',
      ).run(username, fullName, role, at.toISOString(), before.id);
    } catch (error) {
      throw uniqueUsername(error);
    }
    // El bloqueo sigue al usuario al cambiarle el nombre; los intentos que había con el nombre nuevo no cuentan.
    if (username !== before.username) {
      db.prepare('DELETE FROM login_attempts WHERE username = ?').run(username);
      db.prepare('UPDATE login_attempts SET username = ? WHERE username = ?').run(username, before.username);
    }
    const after = visibleUser(db, before.id);
    recordAudit(db, {
      actor,
      action: 'user_updated',
      entity: 'user',
      entityId: after.id,
      before: snapshot(before),
      after: snapshot(after),
      at,
    });
    return after;
  })();
}

export function setUserActive(db, actor, args = {}, { now = () => new Date() } = {}) {
  if (typeof args.active !== 'boolean') throw new TypeError('active tiene que ser verdadero o falso');
  const at = now();
  return db.transaction(() => {
    const before = visibleUser(db, args.id);
    if (before.active === args.active) return before;
    if (!args.active && before.id === actor.id)
      throw new UserError('El propio usuario no se puede desactivar. Otro administrador puede hacerlo.');
    if (!args.active && before.role === 'administrador' && activeAdmins(db) <= 1) {
      throw new UserError('Tiene que quedar al menos un administrador activo.');
    }
    db.prepare('UPDATE users SET active = ?, updated_at = ?, change_count = change_count + 1 WHERE id = ?').run(
      args.active ? 1 : 0,
      at.toISOString(),
      before.id,
    );
    const after = visibleUser(db, before.id);
    recordAudit(db, {
      actor,
      action: args.active ? 'user_activated' : 'user_deactivated',
      entity: 'user',
      entityId: after.id,
      before: snapshot(before),
      after: snapshot(after),
      at,
    });
    return after;
  })();
}

// Restablecer la clave también desbloquea al usuario, y la persona elige una propia al entrar.
export async function resetPassword(db, actor, args = {}, { now = () => new Date() } = {}) {
  visibleUser(db, args.id);
  const problem = passwordProblem(args.password);
  if (problem) throw new UserError(problem, { field: 'password' });
  const hash = await hashPassword(args.password);
  const at = now();
  return db.transaction(() => {
    const user = visibleUser(db, args.id);
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ?, change_count = change_count + 1 WHERE id = ?',
    ).run(hash, at.toISOString(), user.id);
    db.prepare('DELETE FROM login_attempts WHERE username = ?').run(user.username);
    recordAudit(db, { actor, action: 'password_reset', entity: 'user', entityId: user.id, at });
    return visibleUser(db, user.id);
  })();
}
