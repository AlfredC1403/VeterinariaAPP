import { hashPassword, verifyPassword } from '../auth/password.js';
import { hashToken, newToken } from '../auth/tokens.js';
import { HttpError } from '../http/http.js';
import { cleanText } from '../domain/validation.js';
import { formatTime } from '../../public/js/shared/format.js';
import { audit } from './audit.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
// Equipos bloqueados en un día que bloquean al usuario en todos.
const MAX_LOCKED_DEVICES = 3;
// Igual que el máximo de validateUser: un nombre más largo no puede existir.
const MAX_USERNAME_LENGTH = 40;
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

// Equipo con el que se cuenta el bloqueo. En IPv6 cada conexión suele tener muchas direcciones
// del mismo bloque /64, así que se agrupan por bloque.
export function lockAddress(ip) {
  const value = String(ip ?? '')
    .trim()
    .toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped) return mapped[1];
  if (!value.includes(':')) return value.slice(0, 64);
  const [head, tail] = value.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

// Cada intento se cuenta antes de revisar la contraseña, en una sola sentencia: con intentos en
// paralelo, el que pasa del límite queda bloqueado aunque los anteriores no hayan terminado.
// El sexto intento activa el bloqueo; un acierto antes de eso borra la cuenta.
async function countAttempt(db, lockKey) {
  const { rows } = await db.query(
    `INSERT INTO login_locks (username, ip, failed_attempts) VALUES ($1, $2, 1)
     ON CONFLICT (username, ip) DO UPDATE SET
       failed_attempts = CASE WHEN login_locks.locked_until > now() THEN login_locks.failed_attempts
                              WHEN login_locks.failed_attempts + 1 > $3 THEN 0
                              ELSE login_locks.failed_attempts + 1 END,
       locked_until = CASE WHEN login_locks.locked_until > now() THEN login_locks.locked_until
                           WHEN login_locks.failed_attempts + 1 > $3 THEN now() + make_interval(mins => $4)
                           ELSE NULL END,
       updated_at = now()
     RETURNING locked_until, locked_until = now() + make_interval(mins => $4) AS just_locked`,
    [...lockKey, MAX_FAILED_ATTEMPTS, LOCK_MINUTES],
  );
  if (rows[0].just_locked) await db.query('INSERT INTO login_lock_events (username, ip) VALUES ($1, $2)', lockKey);
  return rows[0].locked_until;
}

// Con el bloqueo de un equipo nuevo, si ya van 3 equipos en el último día el usuario queda
// bloqueado en todos. Devuelve true si el usuario está bloqueado en todos los equipos.
async function blockIfManyDevices(db, username) {
  const { rows } = await db.query(
    `INSERT INTO login_blocks (username)
     SELECT $1 WHERE (SELECT count(DISTINCT ip) FROM login_lock_events WHERE username = $1 AND locked_at > now() - interval '1 day') >= $2
     ON CONFLICT (username) DO NOTHING
     RETURNING username`,
    [username, MAX_LOCKED_DEVICES],
  );
  return rows.length > 0;
}

const BLOCKED_MESSAGE =
  'Usuario bloqueado en todos los equipos por intentos fallidos en varios equipos. Pedir al superadmin que le cambie la contraseña o que lo desbloquee desde el servidor.';

export async function login(db, { username, password, ip, timeZone }) {
  const invalid = new HttpError(401, 'Usuario o contraseña incorrectos.', { code: 'invalid_credentials' });
  const name = cleanText(username, 200).toLowerCase();
  if (!name || typeof password !== 'string' || !password) {
    throw new HttpError(400, 'Ingresar el usuario y la contraseña.', { code: 'missing_credentials' });
  }
  const shortName = name.slice(0, MAX_USERNAME_LENGTH);
  const lockKey = [shortName, lockAddress(ip)];
  const { rows } =
    name.length > MAX_USERNAME_LENGTH
      ? { rows: [] }
      : await db.query(
          `SELECT u.*, b.name AS branch_name, b.active AS branch_active
             FROM users u LEFT JOIN branches b ON b.id = u.branch_id
            WHERE lower(u.username) = $1`,
          [name],
        );
  const row = rows[0];
  const blocked = (await db.query('SELECT 1 FROM login_blocks WHERE username = $1', [shortName])).rows.length > 0;
  if (blocked) {
    await audit(db, {
      userId: row?.id ?? null,
      branchId: row?.branch_id,
      action: 'login_blocked',
      entity: 'user',
      entityId: row?.id ?? shortName,
      ip,
    });
    throw new HttpError(423, BLOCKED_MESSAGE, { code: 'blocked' });
  }
  // Vale igual para un nombre que no existe, así el bloqueo no revela qué usuarios existen.
  const lockedUntil = await countAttempt(db, lockKey);
  if (lockedUntil && (await blockIfManyDevices(db, shortName))) {
    if (row) await db.query('UPDATE sessions SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL', [row.id]);
    await audit(db, {
      userId: row?.id ?? null,
      branchId: row?.branch_id,
      action: 'user_blocked',
      entity: 'user',
      entityId: row?.id ?? shortName,
      ip,
    });
    throw new HttpError(423, BLOCKED_MESSAGE, { code: 'blocked' });
  }
  if (lockedUntil) {
    await audit(db, {
      userId: row?.id ?? null,
      branchId: row?.branch_id,
      action: 'login_locked',
      entity: 'user',
      entityId: row?.id ?? shortName,
      ip,
    });
    throw new HttpError(
      423,
      `Usuario bloqueado en este equipo por varios intentos fallidos. Probar de nuevo después de las ${formatTime(lockedUntil, timeZone)}.`,
      { code: 'locked' },
    );
  }
  if (!row || !row.active) {
    await verifyPassword(password, DUMMY_HASH);
    await audit(db, { userId: row?.id ?? null, action: 'login_failed', entity: 'user', entityId: shortName, ip });
    throw invalid;
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login_failed', entity: 'user', entityId: row.id, ip });
    throw invalid;
  }
  // Contraseña correcta: se borra la cuenta de intentos de este equipo y, de paso, las viejas.
  await db.query("DELETE FROM login_locks WHERE (username = $1 AND ip = $2) OR updated_at < now() - interval '1 day'", lockKey);
  await db.query("DELETE FROM login_lock_events WHERE locked_at < now() - interval '1 day'");
  if (row.role === 'cashier' && !row.branch_active) {
    await audit(db, { userId: row.id, branchId: row.branch_id, action: 'login_branch_inactive', entity: 'user', entityId: row.id, ip });
    throw new HttpError(403, 'La sucursal de este usuario está desactivada. Pedir al superadmin que la active.', {
      code: 'branch_inactive',
    });
  }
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
