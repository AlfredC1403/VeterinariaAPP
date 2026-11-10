import { hashPassword, verifyPassword } from '../auth/password.js';
import { hashToken, newToken } from '../auth/tokens.js';
import { HttpError } from '../http/http.js';
import { formatTime } from '../../public/js/shared/format.js';
import { audit } from './audit.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
// Hash fijo para que un usuario inexistente tarde lo mismo que una contraseña errónea.
const DUMMY_HASH = await hashPassword('usuario-inexistente');

function userFromRow(row) {
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    branchId: row.branch_id,
    branchName: row.branch_name ?? null,
    active: row.active,
  };
}

export async function login(db, { username, password, ip, timeZone }) {
  const invalid = new HttpError(401, 'Usuario o contraseña incorrectos.', { code: 'invalid_credentials' });
  const name = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!name || typeof password !== 'string' || !password) {
    throw new HttpError(400, 'Ingresar el usuario y la contraseña.', { code: 'missing_credentials' });
  }
  const { rows } = await db.query(
    `SELECT u.*, b.name AS branch_name, b.active AS branch_active
       FROM users u LEFT JOIN branches b ON b.id = u.branch_id
      WHERE lower(u.username) = $1`,
    [name],
  );
  const row = rows[0];
  if (!row || !row.active) {
    await verifyPassword(password, DUMMY_HASH);
    await audit(db, { userId: row?.id ?? null, action: 'login_failed', entity: 'user', entityId: name, ip });
    throw invalid;
  }
  if (row.locked_until && row.locked_until > new Date()) {
    await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login_locked', entity: 'user', entityId: row.id, ip });
    throw new HttpError(
      423,
      `Usuario bloqueado por varios intentos fallidos. Probar de nuevo después de las ${formatTime(row.locked_until, timeZone)}.`,
      { code: 'locked' },
    );
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    // Incremento atómico: con intentos en paralelo cada uno suma sobre el valor ya guardado.
    await db.query(
      `UPDATE users SET failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0 ELSE failed_attempts + 1 END,
              locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
        WHERE id = $1`,
      [row.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES],
    );
    await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login_failed', entity: 'user', entityId: row.id, ip });
    throw invalid;
  }
  if (row.role === 'cashier' && !row.branch_active) {
    await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login_branch_inactive', entity: 'user', entityId: row.id, ip });
    throw new HttpError(403, 'La sucursal de este usuario está desactivada. Pedir al administrador que la active.', {
      code: 'branch_inactive',
    });
  }
  await db.query('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1', [row.id]);
  const token = newToken();
  await db.query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [hashToken(token), row.id]);
  await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login', entity: 'user', entityId: row.id, ip });
  return { token, user: userFromRow(row) };
}

// Devuelve el usuario de la sesión o null. Cierra la sesión si pasó el tiempo de inactividad.
export async function resolveSession(db, token, { idleMinutes }) {
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT s.id AS session_id, s.last_seen_at, u.*, b.name AS branch_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN branches b ON b.id = u.branch_id
      WHERE s.token_hash = $1 AND s.ended_at IS NULL`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  const idleMs = Date.now() - row.last_seen_at.getTime();
  if (!row.active || idleMs > idleMinutes * 60_000) {
    await db.query('UPDATE sessions SET ended_at = now() WHERE id = $1', [row.session_id]);
    if (row.active) {
      await audit(db, { userId: row.id, branchId: row.branch_id, action: 'session_expired', entity: 'user', entityId: row.id });
    }
    return null;
  }
  if (idleMs > 30_000) {
    await db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]);
  }
  return { sessionId: row.session_id, user: userFromRow(row) };
}

export async function logout(db, session, ip) {
  await db.query('UPDATE sessions SET ended_at = now() WHERE id = $1 AND ended_at IS NULL', [session.sessionId]);
  await audit(db, {
    userId: session.user.id,
    branchId: session.user.branchId,
    action: 'logout',
    entity: 'user',
    entityId: session.user.id,
    ip,
  });
}
