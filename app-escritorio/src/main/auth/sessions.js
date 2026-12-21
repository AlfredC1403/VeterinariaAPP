import { UserError } from '../errors.js';
import { INVALID_USERNAME, recordAudit } from '../audit.js';
import { checkBranchName } from '../settings.js';
import { formatTime } from '../../renderer/js/shared/format.js';
import { can } from '../../renderer/js/shared/permissions.js';
import { SESSION_EXPIRED } from '../../renderer/js/shared/messages.js';
import { passwordProblem } from '../../renderer/js/shared/passwords.js';
import { hashPassword, verifyPassword } from './password.js';
import { checkUsername, normalizeUsername, userFromRow, USERNAME_PATTERN } from './users-data.js';

export const IDLE_MINUTES = 15;

// VETCASTRO_IDLE_MINUTES acorta la inactividad en las pruebas de punta a punta. Un valor no válido se ignora.
export function idleMinutesFrom(env = process.env) {
  const value = Number(env.VETCASTRO_IDLE_MINUTES);
  return Number.isFinite(value) && value > 0 ? value : IDLE_MINUTES;
}
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

// Fin del bloqueo que vale en este momento, o null si no hay. Un fin más allá de LOCK_MINUTES se hizo con la hora
// adelantada y se acorta a LOCK_MINUTES desde ahora; una fecha ilegible cuenta como bloqueo recién hecho.
export function activeLockUntil(lockedUntil, now) {
  if (!lockedUntil) return null;
  const left = new Date(lockedUntil).getTime() - now.getTime();
  if (left <= 0) return null;
  if (left <= LOCK_MINUTES * 60_000) return lockedUntil;
  return new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString();
}

export const INVALID_LOGIN = 'Usuario o clave incorrectos.';
export const LOGIN_REQUIRED = 'Iniciar sesión para seguir.';
export { SESSION_EXPIRED };
export const FORBIDDEN = 'Este usuario no tiene permiso para esta acción. Si hace falta, avisar al administrador.';
export const MUST_CHANGE = 'Cambiar la clave antes de seguir.';

// Un nombre inexistente tarda lo mismo que una clave errónea.
const DUMMY_HASH = await hashPassword('usuario-inexistente');

const lockedMessage = (until) =>
  `Usuario bloqueado por varios intentos fallidos. Probar de nuevo después de las ${formatTime(until)} o pedir al administrador que le restablezca la clave.`;

// Sesión de esta computadora: una ventana, una persona a la vez. Vive en el proceso principal, nunca en la pantalla.
export function createSessions({ db, now = () => new Date(), idleMinutes = IDLE_MINUTES }) {
  let current = null;

  const userById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

  function attempts(name) {
    return (
      db.prepare('SELECT failed_count, locked_until FROM login_attempts WHERE username = ?').get(name) ?? {
        failed_count: 0,
        locked_until: null,
      }
    );
  }

  function saveAttempts(name, failedCount, lockedUntil) {
    db.prepare(
      `INSERT INTO login_attempts (username, failed_count, locked_until, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (username) DO UPDATE SET failed_count = excluded.failed_count, locked_until = excluded.locked_until, updated_at = excluded.updated_at`,
    ).run(name, failedCount, lockedUntil, now().toISOString());
  }

  function lock(name) {
    const until = new Date(now().getTime() + LOCK_MINUTES * 60_000);
    saveAttempts(name, 0, until.toISOString());
    return until;
  }

  // Cierra la sesión si pasó el tiempo sin uso. Devuelve el usuario activo o null. Un cambio de hora de la computadora
  // mayor que ese tiempo, hacia adelante o hacia atrás, también la cierra: no se puede saber cuánto tiempo pasó.
  function expireIfIdle() {
    if (!current) return null;
    const elapsed = now().getTime() - current.lastActivity;
    if (Math.abs(elapsed) > idleMinutes * 60_000) {
      const user = current.user;
      current = null;
      // Un salto hacia adelante no se distingue de la falta de uso; uno hacia atrás sí, y queda anotado.
      const after = elapsed < 0 ? { clockBack: true } : null;
      recordAudit(db, { actor: user, action: 'session_expired', entity: 'user', entityId: user.id, after, at: now() });
      return null;
    }
    return current.user;
  }

  async function login(args) {
    const name = normalizeUsername(args?.username);
    const password = args?.password;
    if (!name || typeof password !== 'string' || !password) throw new UserError('Ingresar el usuario y la clave.');
    const valid = USERNAME_PATTERN.test(name);
    const key = valid ? name : INVALID_USERNAME;
    const row = valid ? db.prepare('SELECT * FROM users WHERE username = ?').get(name) : undefined;
    // Un intento con el nombre del superadmin queda como el de un nombre que no existe, para no revelar que existe.
    const known = row && row.role !== 'superadmin' ? row : null;
    const audit = (action) =>
      recordAudit(db, {
        actor: known ? userFromRow(known) : null,
        username: key,
        action,
        entity: 'user',
        entityId: known?.id ?? null,
        at: now(),
      });

    const state = attempts(key);
    const lockedUntil = activeLockUntil(state.locked_until, now());
    if (lockedUntil) {
      // El fin acortado se guarda: si no, cada intento lo correría otros LOCK_MINUTES.
      if (lockedUntil !== state.locked_until) saveAttempts(key, state.failed_count, lockedUntil);
      audit('login_locked');
      throw new UserError(lockedMessage(lockedUntil), { code: 'locked' });
    }
    // Los intentos se cuentan antes de revisar la clave: varios a la vez no pasan del límite.
    if (state.failed_count >= MAX_FAILED_ATTEMPTS) {
      const until = lock(key);
      audit('login_locked');
      throw new UserError(lockedMessage(until), { code: 'locked' });
    }
    const failedCount = state.failed_count + 1;
    saveAttempts(key, failedCount, null);

    const usable = row && row.active === 1 && row.role !== 'soporte';
    const correct = usable ? await verifyPassword(password, row.password_hash) : (await verifyPassword(password, DUMMY_HASH), false);
    if (!correct) {
      audit('login_failed');
      if (failedCount >= MAX_FAILED_ATTEMPTS) {
        const until = lock(key);
        audit('user_locked');
        throw new UserError(lockedMessage(until), { code: 'locked' });
      }
      throw new UserError(INVALID_LOGIN, { code: 'invalid_credentials' });
    }
    db.prepare('DELETE FROM login_attempts WHERE username = ?').run(key);
    // Otra persona que entra cierra la sesión de la anterior.
    if (current) logout();
    const user = userFromRow(row);
    current = { user, lastActivity: now().getTime() };
    recordAudit(db, { actor: user, action: 'login', entity: 'user', entityId: user.id, at: now() });
    return status();
  }

  function logout() {
    if (!current) return status();
    const user = current.user;
    current = null;
    recordAudit(db, { actor: user, action: 'logout', entity: 'user', entityId: user.id, at: now() });
    return status();
  }

  function status() {
    const user = expireIfIdle();
    return { user, idleMinutes };
  }

  function touch() {
    if (expireIfIdle()) current.lastActivity = now().getTime();
    return null;
  }

  // Usuario de la sesión para una función de la capa de datos. Revisa inactividad, cambio de clave y permiso (RD-32).
  function authorize({ permission = null, allowPendingPassword = false } = {}) {
    const hadSession = current !== null;
    const user = expireIfIdle();
    if (!user) throw new UserError(hadSession ? SESSION_EXPIRED : LOGIN_REQUIRED, { code: 'session_closed' });
    // Un usuario desactivado o con otro puesto deja de tener permiso en el momento, no al volver a entrar.
    const fresh = userById(user.id);
    if (!fresh || fresh.active !== 1) {
      logout();
      throw new UserError(LOGIN_REQUIRED, { code: 'session_closed' });
    }
    current.user = userFromRow(fresh);
    current.lastActivity = now().getTime();
    if (current.user.mustChangePassword && !allowPendingPassword) throw new UserError(MUST_CHANGE, { code: 'must_change_password' });
    if (permission && !can(current.user, permission)) throw new UserError(FORBIDDEN, { code: 'forbidden' });
    return current.user;
  }

  // Para una función que espera antes de guardar (como calcular una clave): user tiene que seguir con la sesión abierta.
  function authorizeAgain(user, options) {
    if (current && current.user.id !== user.id) throw new UserError(LOGIN_REQUIRED, { code: 'session_closed' });
    return authorize(options);
  }

  async function changePassword(args) {
    const user = authorize({ allowPendingPassword: true });
    // Mientras se revisa la clave la sesión puede cerrarse o pasar a otra persona.
    const session = current;
    const currentPassword = args?.currentPassword;
    const newPassword = args?.newPassword;
    if (typeof currentPassword !== 'string' || !currentPassword) {
      throw new UserError('Ingresar la clave actual.', { field: 'currentPassword' });
    }
    const problem = passwordProblem(newPassword);
    if (problem) throw new UserError(problem.replace('Ingresar la clave.', 'Ingresar la clave nueva.'), { field: 'newPassword' });
    if (newPassword === currentPassword) {
      throw new UserError('La clave nueva tiene que ser distinta de la actual.', { field: 'newPassword' });
    }
    // La clave actual se cuenta con los intentos de entrar: la sesión abierta no permite probar claves sin límite.
    const state = attempts(user.username);
    const failedCount = state.failed_count + 1;
    saveAttempts(user.username, failedCount, state.locked_until);
    const row = userById(user.id);
    if (!(await verifyPassword(currentPassword, row.password_hash))) {
      if (failedCount >= MAX_FAILED_ATTEMPTS) {
        const until = lock(user.username);
        recordAudit(db, { actor: user, action: 'user_locked', entity: 'user', entityId: user.id, at: now() });
        if (current === session) logout();
        throw new UserError(lockedMessage(until), { code: 'session_closed' });
      }
      throw new UserError('La clave actual no es correcta.', { field: 'currentPassword' });
    }
    db.prepare('DELETE FROM login_attempts WHERE username = ?').run(user.username);
    const hash = await hashPassword(newPassword);
    const at = now();
    db.transaction(() => {
      db.prepare(
        'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ?, change_count = change_count + 1 WHERE id = ?',
      ).run(hash, at.toISOString(), user.id);
      recordAudit(db, { actor: user, action: 'password_changed', entity: 'user', entityId: user.id, at });
    })();
    if (current === session) session.user = userFromRow(userById(user.id));
    return status();
  }

  return {
    login,
    logout,
    status,
    touch,
    authorize,
    authorizeAgain,
    changePassword,
    // Para el log de errores: quién estaba usando la app, sin revisar inactividad ni permisos.
    currentUserId: () => current?.user.id ?? null,
  };
}

// Primer arranque: crea el superadmin con la clave que define Moises, y el administrador y el cajero con una clave
// inicial que cambian al entrar por primera vez (plan, Fase 2).
export function setupNeeded(db) {
  return !db.prepare("SELECT 1 FROM users WHERE role = 'superadmin'").get();
}

export async function runSetup(db, args, { now = () => new Date() } = {}) {
  if (!setupNeeded(db)) throw new UserError('Esta computadora ya está preparada.', { code: 'setup_done' });
  const branchName = checkBranchName(args?.branchName);
  const superadminUsername = checkUsernameFor('superadminUsername', args?.superadminUsername);
  if (['cajero', 'administrador', 'soporte'].includes(superadminUsername)) {
    throw new UserError('Ese usuario ya lo usa la aplicación. Elegir otro.', { field: 'superadminUsername' });
  }
  // Sin respuesta, se prepara en modo pruebas: así empieza cada sucursal (plan, sección 7).
  const testMode = args?.testMode ?? true;
  if (typeof testMode !== 'boolean') throw new TypeError('Modo pruebas no válido');
  for (const field of ['superadminPassword', 'adminPassword', 'cashierPassword']) {
    const problem = passwordProblem(args?.[field]);
    if (problem) throw new UserError(problem, { field });
  }
  const [superHash, adminHash, cashierHash] = await Promise.all([
    hashPassword(args.superadminPassword),
    hashPassword(args.adminPassword),
    hashPassword(args.cashierPassword),
  ]);
  const at = now().toISOString();
  db.transaction(() => {
    // Se vuelve a revisar dentro de la transacción: dos pedidos a la vez no crean dos superadmins.
    if (!setupNeeded(db)) throw new UserError('Esta computadora ya está preparada.', { code: 'setup_done' });
    db.prepare(
      'UPDATE branch_settings SET branch_name = ?, test_mode = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1',
    ).run(branchName, testMode ? 1 : 0, at);
    const insert = db.prepare(
      `INSERT INTO users (username, full_name, role, password_hash, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(superadminUsername, 'Superadmin', 'superadmin', superHash, 0, at, at);
    const support = userFromRow(db.prepare("SELECT * FROM users WHERE role = 'soporte'").get());
    for (const [username, fullName, role, hash] of [
      ['administrador', 'Administrador', 'administrador', adminHash],
      ['cajero', 'Cajero', 'cajero', cashierHash],
    ]) {
      const { lastInsertRowid } = insert.run(username, fullName, role, hash, 1, at, at);
      // La preparación es una herramienta técnica: lo que crea queda a nombre del usuario técnico sin clave.
      recordAudit(db, {
        actor: support,
        action: 'user_created',
        entity: 'user',
        entityId: lastInsertRowid,
        after: { username, fullName, role },
        at: new Date(at),
      });
    }
  })();
  return { done: true };
}

function checkUsernameFor(field, value) {
  try {
    return checkUsername(value);
  } catch (error) {
    error.field = field;
    throw error;
  }
}
