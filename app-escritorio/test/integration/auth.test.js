import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSetup, setupNeeded, LOCK_MINUTES, MAX_FAILED_ATTEMPTS, IDLE_MINUTES } from '../../src/main/auth/sessions.js';
import { recordAudit } from '../../src/main/audit.js';
import { auditRows, fakeClock, loginReady, PASSWORDS, preparedDb } from './helpers.js';

const login = (api, username, password) => api.call('session.login', { username, password });

test('el primer arranque crea el superadmin, el administrador y el cajero, y no se repite', async (t) => {
  const { db, api } = await preparedDb(t, { setup: false });
  assert.equal(api.call('setup.status').value.needed, true);
  const missing = await api.call('setup.run', { branchName: 'Principal', superadminUsername: 'moises', superadminPassword: 'corta' });
  assert.equal(missing.ok, false);
  assert.equal(missing.field, 'superadminPassword');
  assert.equal(db.prepare('SELECT count(*) FROM users').pluck().get(), 1);

  const taken = await api.call('setup.run', {
    branchName: 'Principal',
    superadminUsername: 'Cajero',
    superadminPassword: PASSWORDS.superadmin,
    adminPassword: PASSWORDS.administrador,
    cashierPassword: PASSWORDS.cajero,
  });
  assert.equal(taken.field, 'superadminUsername');

  const ok = await api.call('setup.run', {
    branchName: '  Sucursal   Centro ',
    superadminUsername: ' Moises ',
    superadminPassword: PASSWORDS.superadmin,
    adminPassword: PASSWORDS.administrador,
    cashierPassword: PASSWORDS.cajero,
  });
  assert.equal(ok.ok, true, ok.message);
  assert.equal(setupNeeded(db), false);
  assert.equal(api.call('settings.get').value.branchName, 'Sucursal Centro');
  const users = db.prepare('SELECT username, role, must_change_password FROM users ORDER BY id').all();
  assert.deepEqual(users, [
    { username: 'soporte', role: 'soporte', must_change_password: 0 },
    { username: 'moises', role: 'superadmin', must_change_password: 0 },
    { username: 'administrador', role: 'administrador', must_change_password: 1 },
    { username: 'cajero', role: 'cajero', must_change_password: 1 },
  ]);
  // La creación del administrador y del cajero queda a nombre de Soporte técnico; la del superadmin no deja rastro.
  const rows = auditRows(db);
  assert.deepEqual(
    rows.map((r) => [r.action, r.username, JSON.parse(r.after_value).username, r.branch_name]),
    [
      ['user_created', 'soporte', 'administrador', 'Sucursal Centro'],
      ['user_created', 'soporte', 'cajero', 'Sucursal Centro'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(rows), /moises|hash|clave/);

  const again = await api.call('setup.run', {
    branchName: 'Otra',
    superadminUsername: 'otro',
    superadminPassword: PASSWORDS.superadmin,
    adminPassword: PASSWORDS.administrador,
    cashierPassword: PASSWORDS.cajero,
  });
  assert.equal(again.code, 'setup_done');
  await assert.rejects(runSetup(db, { branchName: 'x' }), /ya está preparada/);
});

test('las claves se guardan con hash y la base no admite un segundo superadmin', async (t) => {
  const { db } = await preparedDb(t);
  for (const hash of db.prepare("SELECT password_hash FROM users WHERE role != 'soporte'").pluck().all()) {
    assert.match(hash, /^scrypt\$/);
    assert.doesNotMatch(hash, /clave/);
  }
  assert.throws(
    () =>
      db
        .prepare(
          "INSERT INTO users (username, full_name, role, password_hash, created_at, updated_at) VALUES ('otro', 'x', 'superadmin', 'h', 'a', 'a')",
        )
        .run(),
    /UNIQUE/,
  );
  assert.throws(
    () => db.prepare("INSERT INTO users (username, full_name, role, created_at, updated_at) VALUES ('sin', 'x', 'cajero', 'a', 'a')").run(),
    /CHECK/,
  );
});

test('entrar, salir y la auditoría de cada paso', async (t) => {
  const { db, api } = await preparedDb(t);
  assert.equal((await login(api, '', '')).message, 'Ingresar el usuario y la clave.');
  const wrong = await login(api, 'cajero', 'otra-clave');
  assert.equal(wrong.message, 'Usuario o clave incorrectos.');
  const unknown = await login(api, 'nadie', 'otra-clave');
  assert.equal(unknown.message, wrong.message);

  const ok = await login(api, ' CAJERO ', PASSWORDS.cajero);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.user.username, 'cajero');
  assert.equal(ok.value.user.mustChangePassword, true);
  assert.equal(ok.value.idleMinutes, IDLE_MINUTES);
  assert.equal(api.call('session.logout').ok, true);
  assert.equal(api.call('session.status').value.user, null);

  const rows = auditRows(db).filter((r) => r.action !== 'user_created');
  assert.deepEqual(
    rows.map((r) => [r.action, r.username]),
    [
      ['login_failed', 'cajero'],
      ['login_failed', 'nadie'],
      ['login', 'cajero'],
      ['logout', 'cajero'],
    ],
  );
  const cashierId = db.prepare("SELECT id FROM users WHERE username = 'cajero'").pluck().get();
  assert.equal(rows[0].user_id, cashierId);
  assert.equal(rows[1].user_id, null);
  assert.equal(rows[2].branch_name, 'Principal');
  assert.equal(rows[2].occurred_at, '2026-11-15T15:00:00.000Z');
});

test(`${MAX_FAILED_ATTEMPTS} intentos fallidos bloquean el usuario ${LOCK_MINUTES} minutos, también si no existe`, async (t) => {
  const clock = fakeClock();
  const { db, api } = await preparedDb(t, { clock });
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) assert.equal((await login(api, 'cajero', 'mala-clave')).code, 'invalid_credentials');
  const locked = await login(api, 'cajero', 'mala-clave');
  assert.equal(locked.code, 'locked');
  // 15:00 UTC son las 09:00 en Honduras; el bloqueo termina 15 minutos después.
  assert.match(locked.message, /después de las 09:15 .*administrador/);
  // Con el usuario bloqueado ni la clave correcta entra.
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(LOCK_MINUTES + 1);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);

  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await login(api, 'no-existe', 'mala-clave');
  assert.equal((await login(api, 'no-existe', 'mala-clave')).code, 'locked');
  const actions = auditRows(db).map((r) => r.action);
  assert.equal(actions.filter((a) => a === 'user_locked').length, 2);
  assert.equal(actions.filter((a) => a === 'login_locked').length, 2);
});

test('varios intentos a la vez no pasan del límite', async (t) => {
  const { api } = await preparedDb(t);
  const results = await Promise.all(Array.from({ length: 20 }, () => login(api, 'cajero', 'mala-clave')));
  assert.equal(results.filter((r) => r.code === 'invalid_credentials').length, MAX_FAILED_ATTEMPTS - 1);
  assert.equal(results.filter((r) => r.code === 'locked').length, 20 - (MAX_FAILED_ATTEMPTS - 1));
});

test('un acierto antes del límite reinicia la cuenta de intentos', async (t) => {
  const { api } = await preparedDb(t);
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) await login(api, 'cajero', 'mala-clave');
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) assert.equal((await login(api, 'cajero', 'mala-clave')).code, 'invalid_credentials');
});

test('el usuario Soporte técnico no puede iniciar sesión', async (t) => {
  const { db, api } = await preparedDb(t);
  for (const password of ['', 'soporte', 'cualquier-cosa', 'null']) {
    const response = await login(api, 'soporte', password);
    assert.equal(response.ok, false);
  }
  assert.equal(api.call('session.status').value.user, null);
  db.prepare("UPDATE users SET active = 1 WHERE role = 'soporte'").run();
  assert.equal((await login(api, 'soporte', 'x')).ok, false);
});

test('un usuario desactivado no entra y pierde el acceso en el momento', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  await loginReady(sessions, 'administrador');
  db.prepare("UPDATE users SET active = 0 WHERE username = 'administrador'").run();
  assert.equal(api.call('session.changePassword', {}).code, 'session_closed');
  const last = auditRows(db).at(-1);
  assert.deepEqual([last.action, last.username], ['logout', 'administrador']);
  assert.equal((await login(api, 'administrador', `${PASSWORDS.administrador}-nueva`)).code, 'invalid_credentials');
});

test('una sesión del superadmin no deja filas en la auditoría', async (t) => {
  const clock = fakeClock();
  const { db, api, sessions } = await preparedDb(t, { clock });
  const before = auditRows(db).length;
  assert.equal((await login(api, 'MOISES', PASSWORDS.superadmin)).ok, true);
  await sessions.changePassword({ currentPassword: PASSWORDS.superadmin, newPassword: 'otra-clave-super' });
  api.call('session.logout');
  await login(api, 'moises', 'otra-clave-super');
  clock.advance(IDLE_MINUTES + 1);
  assert.equal(api.call('session.status').value.user, null);
  assert.equal(auditRows(db).length, before);
  // La base lo impide aunque alguien llame a la función de auditoría con el superadmin.
  const id = db.prepare("SELECT id FROM users WHERE role = 'superadmin'").pluck().get();
  recordAudit(db, { actor: { id, role: 'superadmin', username: 'moises' }, action: 'login' });
  assert.throws(
    () => db.prepare("INSERT INTO audit_log (occurred_at, user_id, action) VALUES ('2026-11-15T00:00:00Z', ?, 'login')").run(id),
    /no deja auditoría/,
  );
  assert.equal(auditRows(db).length, before);
});

test('la auditoría no se puede cambiar ni borrar desde SQL', async (t) => {
  const { db } = await preparedDb(t);
  assert.ok(auditRows(db).length > 0);
  assert.throws(() => db.prepare("UPDATE audit_log SET action = 'logout'").run(), /no se puede cambiar/);
  assert.throws(() => db.prepare('DELETE FROM audit_log').run(), /no se puede borrar/);
  assert.throws(() => db.exec("UPDATE audit_log SET username = 'otro' WHERE id = 1"), /no se puede cambiar/);
  assert.throws(() => recordAudit(db, { action: 'inventada' }), /desconocida/);
});

test('la sesión se cierra por inactividad sin perder lo guardado', async (t) => {
  const clock = fakeClock();
  const { db, api, sessions } = await preparedDb(t, { clock });
  await loginReady(sessions, 'cajero');
  api.call('settings.setTheme', { theme: 'dark' });
  clock.advance(IDLE_MINUTES - 1);
  api.call('session.touch');
  clock.advance(IDLE_MINUTES - 1);
  assert.equal(api.call('session.status').value.user.username, 'cajero');
  clock.advance(IDLE_MINUTES + 1);
  const expired = api.call('session.changePassword', {});
  assert.equal(expired.code, 'session_closed');
  assert.match(expired.message, /falta de uso/);
  assert.equal(api.call('session.status').value.user, null);
  assert.equal(api.call('settings.get').value.theme, 'dark');
  assert.equal(auditRows(db).at(-1).action, 'session_expired');
  // Un toque sin sesión no la revive.
  api.call('session.touch');
  assert.equal(api.call('session.status').value.user, null);
});

// Fase 13, reloj: lastActivity quedaba en el futuro y la sesión no vencía hasta que el reloj lo alcanzara.
test('un cambio de hora mayor que la inactividad cierra la sesión, hacia atrás o hacia adelante', async (t) => {
  const clock = fakeClock();
  const { db, api, sessions } = await preparedDb(t, { clock });
  const { password } = await loginReady(sessions, 'cajero');
  // Alguien atrasa la hora una hora y pasan 20 minutos sin uso.
  clock.advance(-60 + 20);
  assert.equal(api.call('session.status').value.user, null);
  const expired = auditRows(db).at(-1);
  assert.equal(expired.action, 'session_expired');
  assert.deepEqual(JSON.parse(expired.after_value), { clockBack: true });

  await loginReady(sessions, 'administrador');
  clock.advance(IDLE_MINUTES + 1);
  assert.equal(api.call('session.status').value.user, null);
  assert.equal(auditRows(db).at(-1).after_value, null);

  // Un ajuste de pocos minutos, menor que la inactividad, no la cierra.
  await sessions.login({ username: 'cajero', password });
  clock.advance(-5);
  api.call('session.touch');
  clock.advance(IDLE_MINUTES - 1);
  assert.equal(api.call('session.status').value.user.username, 'cajero');
});

// Fase 13, reloj: el bloqueo duraba hasta la fecha adelantada y el aviso solo decía una hora que ya había pasado.
test('un bloqueo hecho con el reloj adelantado dura a lo sumo sus minutos al corregir la fecha', async (t) => {
  const clock = fakeClock();
  const { api } = await preparedDb(t, { clock });
  clock.advance(3 * 24 * 60);
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await login(api, 'cajero', 'mala-clave');
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(-3 * 24 * 60);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(LOCK_MINUTES - 1);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(2);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);
});

// Revisión: descartar el bloqueo al atrasar la hora daba 5 intentos más por cada atraso.
test('atrasar la hora después del bloqueo no lo quita', async (t) => {
  const clock = fakeClock();
  const { api } = await preparedDb(t, { clock });
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await login(api, 'cajero', 'mala-clave');
  clock.advance(-1);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(-60);
  assert.equal((await login(api, 'cajero', 'mala-clave')).code, 'locked');
  clock.advance(LOCK_MINUTES + 1);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);
});

test('un bloqueo con una fecha ilegible sigue vigente', async (t) => {
  const clock = fakeClock();
  const { db, api } = await preparedDb(t, { clock });
  db.prepare("INSERT INTO login_attempts (username, failed_count, locked_until, updated_at) VALUES ('cajero', 0, 'x', 'x')").run();
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).code, 'locked');
  clock.advance(LOCK_MINUTES + 1);
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);
});

test('la clave inicial se cambia en el primer ingreso y antes no se puede hacer otra cosa', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  await login(api, 'administrador', PASSWORDS.administrador);
  assert.equal(sessions.status().user.mustChangePassword, true);
  assert.throws(() => sessions.authorize({ permission: 'users.manage' }), /Cambiar la clave/);
  const cases = [
    [{}, 'currentPassword', 'Ingresar la clave actual.'],
    [{ currentPassword: PASSWORDS.administrador }, 'newPassword', 'Ingresar la clave nueva.'],
    [
      { currentPassword: PASSWORDS.administrador, newPassword: '1234567' },
      'newPassword',
      'La clave tiene que tener al menos 8 caracteres.',
    ],
    [{ currentPassword: PASSWORDS.administrador, newPassword: 'x'.repeat(129) }, 'newPassword', 'La clave admite hasta 128 caracteres.'],
    [
      { currentPassword: PASSWORDS.administrador, newPassword: PASSWORDS.administrador },
      'newPassword',
      'La clave nueva tiene que ser distinta de la actual.',
    ],
    [{ currentPassword: 'equivocada', newPassword: 'clave-nueva-1' }, 'currentPassword', 'La clave actual no es correcta.'],
  ];
  for (const [args, field, message] of cases) {
    const response = await api.call('session.changePassword', args);
    assert.deepEqual([response.field, response.message], [field, message]);
  }
  const ok = await api.call('session.changePassword', { currentPassword: PASSWORDS.administrador, newPassword: 'clave-nueva-1' });
  assert.equal(ok.value.user.mustChangePassword, false);
  assert.equal(sessions.authorize({ permission: 'users.manage' }).username, 'administrador');
  api.call('session.logout');
  assert.equal((await login(api, 'administrador', PASSWORDS.administrador)).ok, false);
  assert.equal((await login(api, 'administrador', 'clave-nueva-1')).ok, true);
  const changed = auditRows(db).filter((r) => r.action === 'password_changed');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].before_value, null);
});

test('otra persona que entra cierra la sesión de la anterior', async (t) => {
  const { db, sessions } = await preparedDb(t);
  await loginReady(sessions, 'cajero');
  await loginReady(sessions, 'administrador');
  assert.equal(sessions.status().user.username, 'administrador');
  const actions = auditRows(db).map((r) => `${r.action}:${r.username}`);
  assert.ok(actions.indexOf('logout:cajero') < actions.lastIndexOf('login:administrador'));
});

test('el log de errores guarda quién usaba la app', async (t) => {
  const { api, sessions, logged } = await preparedDb(t);
  const { user } = await loginReady(sessions, 'cajero');
  api.call('errors.report', { message: 'falló', screen: '#/inicio' });
  assert.equal(logged.at(-1).userId, user.id);
});

test('la capa de datos revisa la sesión y el permiso de cada función, no solo la pantalla', async (t) => {
  const { api, sessions } = await preparedDb(t);
  const protectedNames = api.names().filter((name) => api.accessOf(name) !== 'public');
  assert.ok(protectedNames.length > 0);
  for (const name of protectedNames) assert.equal((await api.call(name, {})).code, 'session_closed', name);

  await loginReady(sessions, 'moises', PASSWORDS.superadmin);
  for (const permission of ['sales.create', 'inventory.entry', 'products.manage', 'cash.open', 'customers.manage', 'users.manage']) {
    assert.throws(() => sessions.authorize({ permission }), /no tiene permiso/, permission);
  }
  assert.equal(sessions.authorize({ permission: 'tools.technical' }).role, 'superadmin');

  await loginReady(sessions, 'cajero');
  for (const permission of ['users.manage', 'users.view', 'settings.manage', 'audit.view', 'tools.technical']) {
    assert.throws(() => sessions.authorize({ permission }), /no tiene permiso/, permission);
  }
  for (const permission of ['sales.create', 'cash.open', 'cash.close', 'cash.reopen']) {
    assert.equal(sessions.authorize({ permission }).role, 'cajero', permission);
  }
});

test('un intento fallido con el nombre del superadmin queda igual que con un nombre que no existe', async (t) => {
  const { db, api } = await preparedDb(t);
  const before = auditRows(db).length;
  for (let i = 0; i <= MAX_FAILED_ATTEMPTS; i += 1) {
    await login(api, 'Moises', 'mala-clave');
    await login(api, 'nadie', 'mala-clave');
  }
  const shape = (name) =>
    auditRows(db)
      .slice(before)
      .filter((r) => r.username === name)
      .map((r) => [r.action, r.user_id, r.entity, r.entity_id]);
  assert.deepEqual(shape('moises'), shape('nadie'));
  assert.equal(shape('moises').length, MAX_FAILED_ATTEMPTS + 2);
  // Entrar sigue sin dejar rastro.
  const count = auditRows(db).length;
  db.prepare('DELETE FROM login_attempts').run();
  assert.equal((await login(api, 'moises', PASSWORDS.superadmin)).ok, true);
  api.call('session.logout');
  assert.equal(auditRows(db).length, count);
});

test('un usuario que no cumple el formato no queda escrito en la auditoría ni en los intentos', async (t) => {
  const { db, api } = await preparedDb(t);
  const typed = 'Mi Clave Secreta 123';
  for (let i = 0; i <= MAX_FAILED_ATTEMPTS; i += 1) await login(api, typed, 'x');
  assert.equal((await login(api, 'otra clave secreta', 'x')).code, 'locked');
  assert.doesNotMatch(JSON.stringify(auditRows(db)), /secreta/i);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM login_attempts').all()), /secreta/i);
  const row = auditRows(db).at(-1);
  assert.deepEqual([row.action, row.username, row.user_id], ['login_locked', '(usuario no válido)', null]);
  // Los usuarios con nombre válido siguen entrando.
  assert.equal((await login(api, 'cajero', PASSWORDS.cajero)).ok, true);
});

test('cerrar la sesión mientras se cambia la clave no falla ni deja la sesión abierta', async (t) => {
  const { sessions } = await preparedDb(t);
  const { password } = await loginReady(sessions, 'cajero');
  const changing = sessions.changePassword({ currentPassword: password, newPassword: 'otra-clave-cajero' });
  sessions.logout();
  assert.equal((await changing).user, null);
  assert.equal(sessions.status().user, null);
  assert.equal((await sessions.login({ username: 'cajero', password: 'otra-clave-cajero' })).user.username, 'cajero');
});

test(`${MAX_FAILED_ATTEMPTS} claves actuales equivocadas al cambiar la clave bloquean el usuario y cierran la sesión`, async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  const { password } = await loginReady(sessions, 'cajero');
  const change = () => api.call('session.changePassword', { currentPassword: 'equivocada', newPassword: 'clave-nueva-1' });
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) assert.equal((await change()).field, 'currentPassword');
  const locked = await change();
  assert.equal(locked.code, 'session_closed');
  assert.match(locked.message, /Usuario bloqueado por varios intentos fallidos/);
  assert.equal(sessions.status().user, null);
  assert.deepEqual(
    auditRows(db)
      .slice(-2)
      .map((r) => `${r.action}:${r.username}`),
    ['user_locked:cajero', 'logout:cajero'],
  );
  assert.equal((await login(api, 'cajero', password)).code, 'locked');
});

test('un acierto de la clave actual reinicia la cuenta de intentos', async (t) => {
  const { api, sessions } = await preparedDb(t);
  const { password } = await loginReady(sessions, 'cajero');
  for (let i = 1; i < MAX_FAILED_ATTEMPTS; i += 1) {
    await api.call('session.changePassword', { currentPassword: 'equivocada', newPassword: 'clave-nueva-1' });
  }
  assert.equal((await api.call('session.changePassword', { currentPassword: password, newPassword: 'clave-nueva-1' })).ok, true);
  assert.equal((await login(api, 'cajero', 'mala')).code, 'invalid_credentials');
});

test('una clave de solo espacios no se acepta', async (t) => {
  const { api, sessions } = await preparedDb(t);
  const { password } = await loginReady(sessions, 'cajero');
  const response = await api.call('session.changePassword', { currentPassword: password, newPassword: ' '.repeat(10) });
  assert.deepEqual(
    [response.field, response.message],
    ['newPassword', 'La clave tiene que tener letras, números o signos, no solo espacios.'],
  );
});

test('preparar la computadora sin modo pruebas la deja en uso normal, y un valor que no es sí o no se rechaza', async (t) => {
  const values = {
    branchName: 'Centro',
    superadminUsername: 'moises',
    superadminPassword: PASSWORDS.superadmin,
    adminPassword: PASSWORDS.administrador,
    cashierPassword: PASSWORDS.cajero,
  };
  const normal = await preparedDb(t, { setup: false });
  await runSetup(normal.db, { ...values, testMode: false });
  assert.equal(normal.db.prepare('SELECT test_mode FROM branch_settings').pluck().get(), 0);
  const wrong = await preparedDb(t, { setup: false });
  await assert.rejects(runSetup(wrong.db, { ...values, testMode: 'sí' }), /Modo pruebas no válido/);
  assert.equal(setupNeeded(wrong.db), true);
});
