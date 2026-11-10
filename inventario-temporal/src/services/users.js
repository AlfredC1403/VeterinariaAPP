import { hashPassword } from '../auth/password.js';
import { HttpError } from '../http/http.js';
import { ValidationError, isUuid, likePattern, validatePassword, validateUser } from '../domain/validation.js';
import { audit } from './audit.js';
import { requireBranch } from './catalog.js';
import { queryPage } from './paging.js';

const PUBLIC_COLUMNS = `u.id, u.username, u.full_name, u.role, u.branch_id, u.active, u.created_at,
  EXISTS (SELECT 1 FROM login_locks l WHERE l.username = lower(u.username) AND l.locked_until > now()) AS locked,
  EXISTS (SELECT 1 FROM login_blocks lb WHERE lb.username = lower(u.username)) AS blocked, b.name AS branch_name`;

function toPublic(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    branchId: row.branch_id,
    branchName: row.branch_name,
    active: row.active,
    locked: row.locked,
    blocked: row.blocked,
    createdAt: row.created_at,
  };
}

async function findUser(db, id) {
  if (!isUuid(id)) return null;
  const { rows } = await db.query(`SELECT ${PUBLIC_COLUMNS} FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.id = $1`, [id]);
  return rows[0] ? toPublic(rows[0]) : null;
}

export async function listUsers(db, paging, { q = '' } = {}) {
  return queryPage(
    db,
    `SELECT ${PUBLIC_COLUMNS}, count(*) OVER () AS total
       FROM users u LEFT JOIN branches b ON b.id = u.branch_id
      WHERE $1 = '' OR u.username ILIKE '%' || $1 || '%' OR u.full_name ILIKE '%' || $1 || '%'
      ORDER BY u.active DESC, lower(u.full_name), u.id
      LIMIT $2 OFFSET $3`,
    [likePattern(q)],
    paging,
    toPublic,
  );
}

// FOR UPDATE: dos superadmins que se quitan a la vez no pueden contar cada uno al otro como el que queda.
async function countActiveSuperadmins(db, exceptId) {
  const { rows } = await db.query(`SELECT id FROM users WHERE role = 'superadmin' AND active FOR UPDATE`);
  return rows.filter((r) => r.id !== exceptId).length;
}

export async function createUser(db, actor, input) {
  const data = validateUser(input, { requirePassword: true });
  if (data.branchId) await requireBranch(db, data.branchId);
  try {
    const { rows } = await db.query(
      `INSERT INTO users (username, full_name, password_hash, role, branch_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [data.username, data.fullName, await hashPassword(data.password), data.role, data.branchId],
    );
    // Los intentos con un nombre que todavía no existía no pasan al usuario nuevo.
    await unblock(db, data.username);
    const user = await findUser(db, rows[0].id);
    await audit(db, { userId: actor.id, branchId: user.branchId, action: 'user_created', entity: 'user', entityId: user.id, after: user });
    return user;
  } catch (error) {
    if (error.code === '23505') throw new ValidationError({ username: 'Ya existe un usuario con ese nombre.' });
    throw error;
  }
}

export async function updateUser(db, actor, id, input) {
  const before = await findUser(db, id);
  if (!before) throw new HttpError(404, 'El usuario no existe.');
  const data = validateUser({ ...input, password: undefined }, { requirePassword: false });
  const active = input.active !== false;
  // Una sucursal desactivada no impide editar o desactivar a sus cajeros; solo asignarla o reactivarlos en ella.
  if (data.branchId && (data.branchId !== before.branchId || (active && !before.active))) await requireBranch(db, data.branchId);
  if (before.role === 'superadmin' && (data.role !== 'superadmin' || !active) && (await countActiveSuperadmins(db, id)) === 0) {
    throw new ValidationError({ [active ? 'role' : 'active']: 'Tiene que quedar al menos un superadmin activo.' });
  }
  try {
    await db.query(
      `UPDATE users SET username = $2, full_name = $3, role = $4, branch_id = $5, active = $6, updated_at = now() WHERE id = $1`,
      [id, data.username, data.fullName, data.role, data.branchId, active],
    );
  } catch (error) {
    if (error.code === '23505') throw new ValidationError({ username: 'Ya existe un usuario con ese nombre.' });
    throw error;
  }
  if (data.username.toLowerCase() !== before.username.toLowerCase()) {
    // El bloqueo sigue al usuario al cambiarle el nombre; los intentos que había con el nombre nuevo no cuentan.
    await unblock(db, data.username);
    await db.query('UPDATE login_blocks SET username = lower($2) WHERE username = lower($1)', [before.username, data.username]);
    await db.query('UPDATE login_locks SET username = lower($2) WHERE username = lower($1)', [before.username, data.username]);
    await db.query('UPDATE login_lock_events SET username = lower($2) WHERE username = lower($1)', [before.username, data.username]);
  }
  if (!active) await db.query('UPDATE sessions SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [id]);
  const after = await findUser(db, id);
  const action = before.active && !active ? 'user_deactivated' : 'user_updated';
  await audit(db, { userId: actor.id, branchId: after.branchId, action, entity: 'user', entityId: id, before, after });
  return after;
}

// Quita los bloqueos de un nombre. Devuelve si estaba bloqueado en todos los equipos.
async function unblock(db, username) {
  await db.query('DELETE FROM login_locks WHERE username = lower($1)', [username]);
  await db.query('DELETE FROM login_lock_events WHERE username = lower($1)', [username]);
  const { rows } = await db.query('DELETE FROM login_blocks WHERE username = lower($1) RETURNING username', [username]);
  return rows.length > 0;
}

// Desde la terminal del servidor: para el superadmin bloqueado, que no tiene quien le cambie la contraseña.
export async function unblockUser(db, username) {
  const { rows } = await db.query('SELECT id, username, branch_id FROM users WHERE lower(username) = lower($1)', [String(username).trim()]);
  if (!rows[0]) throw new HttpError(404, 'El usuario no existe.');
  const wasBlocked = await unblock(db, rows[0].username);
  await audit(db, {
    branchId: rows[0].branch_id,
    action: 'user_unblocked',
    entity: 'user',
    entityId: rows[0].id,
    before: { username: rows[0].username, blocked: wasBlocked },
    after: { username: rows[0].username, blocked: false },
  });
  return rows[0].username;
}

// Cambiar la contraseña también desbloquea al usuario y cierra sus sesiones abiertas.
export async function setPassword(db, actor, id, password) {
  const user = await findUser(db, id);
  if (!user) throw new HttpError(404, 'El usuario no existe.');
  const error = validatePassword(password);
  if (error) throw new ValidationError({ password: error });
  await db.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [id, await hashPassword(password)]);
  const wasBlocked = await unblock(db, user.username);
  await db.query('UPDATE sessions SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [id]);
  await audit(db, {
    userId: actor.id,
    branchId: user.branchId,
    action: 'user_password_changed',
    entity: 'user',
    entityId: id,
    ...(wasBlocked ? { before: { blocked: true }, after: { blocked: false } } : {}),
  });
}

export async function createInitialSuperadmin(db, { username, fullName, password }) {
  const data = validateUser({ username, fullName, password, role: 'superadmin' }, { requirePassword: true });
  const { rows } = await db.query(
    `INSERT INTO users (username, full_name, password_hash, role) VALUES ($1, $2, $3, 'superadmin') RETURNING id`,
    [data.username, data.fullName, await hashPassword(data.password)],
  );
  await audit(db, { action: 'user_created', entity: 'user', entityId: rows[0].id, after: { username: data.username, role: 'superadmin' } });
  return rows[0].id;
}
