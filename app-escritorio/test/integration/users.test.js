import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, fakeClock, loginReady, PASSWORDS, preparedDb } from './helpers.js';
import { LOCK_MINUTES, MAX_FAILED_ATTEMPTS } from '../../src/main/auth/sessions.js';
import { createUser, setUserActive, updateUser } from '../../src/main/users.js';

async function asAdmin(t, options) {
  const ctx = await preparedDb(t, options);
  const { user } = await loginReady(ctx.sessions, 'administrador');
  return { ...ctx, admin: user };
}

const idOf = (db, username) => db.prepare('SELECT id FROM users WHERE username = ?').pluck().get(username);
const lastAudit = (db) => auditRows(db).at(-1);
const DUPLICATE = 'Ese usuario no se puede usar. Elegir otro.';

test('la lista no muestra al superadmin ni al usuario técnico, en ninguna página ni búsqueda', async (t) => {
  const { api } = await asAdmin(t);
  for (const status of ['active', 'inactive', 'all']) {
    for (const search of ['', 'o', 'moises', 'soporte', 'super', 'Superadmin']) {
      const { rows } = api.call('users.list', { status, search }).value;
      assert.ok(
        rows.every((r) => ['cajero', 'administrador'].includes(r.role)),
        `${status} ${search}`,
      );
    }
  }
  const all = api.call('users.list', {}).value;
  assert.deepEqual(
    all.rows.map((r) => r.username),
    ['administrador', 'cajero'],
  );
  assert.equal(all.total, 2);
  assert.equal(all.pageSize, 25);
  assert.equal(JSON.stringify(all).includes('hash'), false);
});

test('crear un usuario: validación junto a cada campo, clave inicial y auditoría sin la clave', async (t) => {
  const { db, api, admin } = await asAdmin(t);
  const cases = [
    [{}, 'fullName', 'Ingresar el nombre de la persona.'],
    [{ fullName: 'x'.repeat(81) }, 'fullName', 'El nombre admite hasta 80 caracteres.'],
    [{ fullName: 'Ana López' }, 'username', 'Ingresar el usuario.'],
    [{ fullName: 'Ana López', username: 'ana lópez' }, 'username', /de 3 a 40 letras/],
    [{ fullName: 'Ana López', username: 'ab' }, 'username', /de 3 a 40 letras/],
    [{ fullName: 'Ana López', username: 'ana' }, 'role', 'Seleccionar el puesto.'],
    [{ fullName: 'Ana López', username: 'ana', role: 'superadmin' }, 'role', 'Seleccionar el puesto.'],
    [{ fullName: 'Ana López', username: 'ana', role: 'soporte' }, 'role', 'Seleccionar el puesto.'],
    [{ fullName: 'Ana López', username: 'ana', role: 'cajero', password: '1234567' }, 'password', /al menos 8/],
    // El mismo aviso para un nombre visible o uno oculto: no revela qué usuarios ocultos existen.
    [{ fullName: 'Ana López', username: 'Cajero', role: 'cajero', password: '12345678' }, 'username', DUPLICATE],
    [{ fullName: 'Ana López', username: 'moises', role: 'cajero', password: '12345678' }, 'username', DUPLICATE],
    [{ fullName: 'Ana López', username: 'soporte', role: 'cajero', password: '12345678' }, 'username', DUPLICATE],
  ];
  for (const [args, field, message] of cases) {
    const response = await api.call('users.create', args);
    assert.equal(response.field, field, JSON.stringify(args));
    if (message instanceof RegExp) assert.match(response.message, message);
    else assert.equal(response.message, message);
  }
  const created = await api.call('users.create', {
    fullName: '  Ana   López ',
    username: ' ANA.lopez ',
    role: 'cajero',
    password: 'clave-ana-1',
  });
  assert.equal(created.ok, true, created.message);
  assert.deepEqual(
    { ...created.value, id: 0 },
    { id: 0, username: 'ana.lopez', fullName: 'Ana López', role: 'cajero', active: true, mustChangePassword: true },
  );
  const row = lastAudit(db);
  assert.deepEqual([row.action, row.user_id, row.entity_id], ['user_created', admin.id, String(created.value.id)]);
  assert.deepEqual(JSON.parse(row.after_value), { username: 'ana.lopez', fullName: 'Ana López', role: 'cajero', active: true });
  assert.doesNotMatch(JSON.stringify(auditRows(db)), /clave-ana-1|scrypt/);
});

test('cambiar datos guarda antes y después y el propio puesto no se cambia', async (t) => {
  const { db, api, admin } = await asAdmin(t);
  const cashier = idOf(db, 'cajero');
  const before = auditRows(db).length;
  assert.equal(api.call('users.update', { id: cashier, fullName: 'Cajero', username: 'cajero', role: 'cajero' }).ok, true);
  assert.equal(auditRows(db).length, before, 'sin cambios no hay auditoría');

  const updated = api.call('users.update', { id: cashier, fullName: 'Luis Pérez', username: 'luis', role: 'administrador' });
  assert.equal(updated.value.username, 'luis');
  const row = lastAudit(db);
  assert.equal(row.action, 'user_updated');
  assert.deepEqual(JSON.parse(row.before_value), { username: 'cajero', fullName: 'Cajero', role: 'cajero', active: true });
  assert.deepEqual(JSON.parse(row.after_value), { username: 'luis', fullName: 'Luis Pérez', role: 'administrador', active: true });

  assert.match(
    api.call('users.update', { id: admin.id, fullName: 'Admin', username: 'administrador', role: 'cajero' }).message,
    /propio puesto/,
  );
  // Con luis como segundo administrador, se le puede quitar el puesto.
  assert.equal(api.call('users.update', { id: cashier, fullName: 'Luis Pérez', username: 'luis', role: 'cajero' }).ok, true);
  const taken = api.call('users.update', { id: cashier, fullName: 'Luis', username: 'moises', role: 'cajero' });
  assert.deepEqual([taken.field, taken.message], ['username', DUPLICATE]);
  for (const id of [idOf(db, 'moises'), idOf(db, 'soporte'), 9999, -1, '2', null]) {
    const response = api.call('users.update', { id, fullName: 'X', username: 'xxx', role: 'cajero' });
    assert.equal(response.message, 'No se encontró el usuario. Volver a cargar la lista.', String(id));
  }
});

test('desactivar y activar: no el propio usuario, y el desactivado pierde el acceso', async (t) => {
  const { db, api, admin } = await asAdmin(t);
  assert.match(api.call('users.setActive', { id: admin.id, active: false }).message, /propio usuario/);
  const cashier = idOf(db, 'cajero');
  assert.equal(api.call('users.setActive', { id: cashier, active: false }).value.active, false);
  assert.equal(lastAudit(db).action, 'user_deactivated');
  assert.equal(api.call('users.list', {}).value.total, 1);
  assert.equal(api.call('users.list', { status: 'inactive' }).value.rows[0].username, 'cajero');
  assert.equal((await api.call('session.login', { username: 'cajero', password: PASSWORDS.cajero })).code, 'invalid_credentials');
  // Un intento fallido de otra persona no cierra la sesión del administrador.
  assert.equal(api.call('users.setActive', { id: cashier, active: true }).value.active, true);
  assert.equal(lastAudit(db).action, 'user_activated');
  assert.equal(api.call('users.setActive', { id: cashier, active: 'no' }).ok, false);

  // Otro administrador sí se puede desactivar mientras quede quien entró.
  const second = await api.call('users.create', { fullName: 'Otra', username: 'otra', role: 'administrador', password: 'clave-otra-1' });
  assert.equal(api.call('users.setActive', { id: second.value.id, active: false }).ok, true);
});

// Por la pantalla no se llega aquí: quien llama es un administrador activo y no se cambia a sí mismo. La capa de datos lo
// revisa igual por si otra función la llama con otro usuario.
test('la capa de datos no deja sin administrador activo aunque quien llama no sea uno', async (t) => {
  const { db } = await preparedDb(t);
  const outsider = { id: idOf(db, 'moises'), username: 'moises', role: 'superadmin' };
  const adminId = idOf(db, 'administrador');
  assert.throws(() => updateUser(db, outsider, { id: adminId, fullName: 'Administrador', username: 'administrador', role: 'cajero' }), {
    message: 'Tiene que quedar al menos un administrador activo.',
    field: 'role',
  });
  assert.throws(() => setUserActive(db, outsider, { id: adminId, active: false }), {
    message: 'Tiene que quedar al menos un administrador activo.',
  });
  assert.equal(db.prepare('SELECT role, active FROM users WHERE id = ?').get(adminId).active, 1);
});

test('restablecer la clave desbloquea, obliga a cambiarla y no deja la clave en la auditoría', async (t) => {
  const clock = fakeClock();
  const { db, api } = await asAdmin(t, { clock });
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await api.call('session.login', { username: 'cajero', password: 'mala-clave' });
  const listed = api.call('users.list', {}).value.rows.find((r) => r.username === 'cajero');
  assert.ok(listed.lockedUntil);
  const cashier = idOf(db, 'cajero');
  assert.equal((await api.call('users.resetPassword', { id: cashier, password: 'corta' })).field, 'password');
  const reset = await api.call('users.resetPassword', { id: cashier, password: 'temporal-123' });
  assert.equal(reset.value.mustChangePassword, true);
  const audit = lastAudit(db);
  assert.equal(audit.action, 'password_reset');
  assert.deepEqual(JSON.parse(audit.before_value), { locked: true, mustChangePassword: true });
  assert.deepEqual(JSON.parse(audit.after_value), { locked: false, mustChangePassword: true });
  assert.doesNotMatch(JSON.stringify(auditRows(db)), /temporal-123|scrypt/);
  assert.equal(api.call('users.list', {}).value.rows.find((r) => r.username === 'cajero').lockedUntil, null);
  const login = await api.call('session.login', { username: 'cajero', password: 'temporal-123' });
  assert.equal(login.value.user.mustChangePassword, true);
});

// Revisión: la lista y la auditoría comparaban locked_until con la hora y no seguían el criterio del inicio de sesión.
test('la lista y la auditoría ven el bloqueo como el inicio de sesión cuando cambió la hora', async (t) => {
  const clock = fakeClock();
  const { db, api } = await asAdmin(t, { clock });
  const lockedUntil = () => api.call('users.list', {}).value.rows.find((r) => r.username === 'cajero').lockedUntil;
  clock.advance(3 * 24 * 60);
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await api.call('session.login', { username: 'cajero', password: 'mala-clave' });
  clock.advance(-3 * 24 * 60);
  assert.equal(lockedUntil(), new Date(clock.now().getTime() + LOCK_MINUTES * 60_000).toISOString());

  db.prepare("UPDATE login_attempts SET locked_until = 'x' WHERE username = 'cajero'").run();
  assert.ok(lockedUntil());
  await api.call('users.resetPassword', { id: idOf(db, 'cajero'), password: 'temporal-123' });
  assert.deepEqual(JSON.parse(lastAudit(db).before_value), { locked: true, mustChangePassword: true });
});

test('cambiar el nombre de usuario lleva el bloqueo con él', async (t) => {
  const { db, api } = await asAdmin(t);
  for (let i = 0; i < MAX_FAILED_ATTEMPTS; i += 1) await api.call('session.login', { username: 'cajero', password: 'mala-clave' });
  api.call('users.update', { id: idOf(db, 'cajero'), fullName: 'Cajero', username: 'caja1', role: 'cajero' });
  assert.equal((await api.call('session.login', { username: 'caja1', password: PASSWORDS.cajero })).code, 'locked');
});

test('la búsqueda trata % y _ como letras y la paginación respeta 10, 25 y 50', async (t) => {
  const { api } = await asAdmin(t);
  for (let i = 0; i < 12; i += 1) {
    await api.call('users.create', { fullName: `Persona ${i}`, username: `persona${i}`, role: 'cajero', password: 'clave-123-x' });
  }
  assert.equal(api.call('users.list', { search: '%' }).value.total, 0);
  assert.equal(api.call('users.list', { search: '_' }).value.total, 0);
  assert.equal(api.call('users.list', { search: 'PERSONA1' }).value.total, 3);
  const page2 = api.call('users.list', { page: 2, pageSize: 10 }).value;
  assert.deepEqual([page2.page, page2.pageSize, page2.rows.length, page2.total], [2, 10, 4, 14]);
  assert.equal(api.call('users.list', { pageSize: 7 }).value.pageSize, 25);
  assert.equal(api.call('users.list', { page: 99, pageSize: 10 }).value.page, 2);
});

test('el cajero y el superadmin no pueden cambiar usuarios llamando directo a la capa de datos', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  const before = db.prepare('SELECT * FROM users ORDER BY id').all();
  const calls = [
    ['users.list', {}],
    ['users.create', { fullName: 'X', username: 'xxx', role: 'cajero', password: '12345678' }],
    ['users.update', { id: idOf(db, 'administrador'), fullName: 'X', username: 'xxx', role: 'cajero' }],
    ['users.setActive', { id: idOf(db, 'administrador'), active: false }],
    ['users.resetPassword', { id: idOf(db, 'administrador'), password: '12345678' }],
  ];
  await loginReady(sessions, 'cajero');
  for (const [name, args] of calls) assert.equal((await api.call(name, args)).code, 'forbidden', name);
  await loginReady(sessions, 'moises', PASSWORDS.superadmin);
  assert.equal(api.call('users.list', {}).ok, true);
  for (const [name, args] of calls.slice(1)) assert.equal((await api.call(name, args)).code, 'forbidden', name);
  assert.deepEqual(
    db
      .prepare('SELECT * FROM users ORDER BY id')
      .all()
      .filter((r) => r.role !== 'cajero'),
    before.filter((r) => r.role !== 'cajero'),
  );
});

test('la búsqueda no distingue mayúsculas ni tildes, tampoco en letras con tilde', async (t) => {
  const { api } = await asAdmin(t);
  for (const [fullName, username] of [
    ['José Ramírez', 'jramirez'],
    ['Ángeles Núñez', 'anunez'],
  ]) {
    assert.equal((await api.call('users.create', { fullName, username, role: 'cajero', password: 'clave-123-x' })).ok, true);
  }
  const found = (search) => api.call('users.list', { search }).value.rows.map((r) => r.username);
  for (const search of ['ramirez', 'RAMÍREZ', 'Ramírez', 'josé ram']) assert.deepEqual(found(search), ['jramirez'], search);
  for (const search of ['ángeles', 'ANGELES', 'nuñez', 'NÚÑEZ']) assert.deepEqual(found(search), ['anunez'], search);
  assert.deepEqual(found('ram%'), []);
});

test('nadie restablece su propia clave desde Usuarios: se cambia con la clave actual', async (t) => {
  const { db, api, admin } = await asAdmin(t);
  const before = db.prepare('SELECT * FROM users WHERE id = ?').get(admin.id);
  const audits = auditRows(db).length;
  const response = await api.call('users.resetPassword', { id: admin.id, password: 'temporal-123' });
  assert.equal(response.message, 'La propia clave se cambia desde el menú con el nombre, en Cambiar la clave.');
  assert.deepEqual(db.prepare('SELECT * FROM users WHERE id = ?').get(admin.id), before);
  assert.equal(auditRows(db).length, audits);
});

test('si la sesión se cierra mientras se calcula la clave, no se crea ni se restablece nada', async (t) => {
  const { db, api, sessions } = await asAdmin(t);
  const users = db.prepare('SELECT * FROM users ORDER BY id').all();
  const audits = auditRows(db).length;
  const pending = [
    api.call('users.create', { fullName: 'Ana', username: 'ana', role: 'cajero', password: 'clave-ana-1' }),
    api.call('users.resetPassword', { id: idOf(db, 'cajero'), password: 'temporal-123' }),
  ];
  sessions.logout();
  for (const response of await Promise.all(pending)) assert.equal(response.code, 'session_closed', response.message);
  assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(), users);
  assert.deepEqual(
    auditRows(db)
      .slice(audits)
      .map((r) => r.action),
    ['logout'],
  );

  // Otra persona que entra mientras tanto tampoco queda como autora.
  await loginReady(sessions, 'administrador', PASSWORDS.administrador + '-nueva');
  const late = api.call('users.create', { fullName: 'Ana', username: 'ana', role: 'cajero', password: 'clave-ana-1' });
  sessions.logout();
  await loginReady(sessions, 'cajero');
  assert.equal((await late).code, 'session_closed');
  assert.equal(idOf(db, 'ana'), undefined);
});

test('los intentos fallidos que quedaron con un nombre no pasan al usuario que lo toma', async (t) => {
  const { db, api } = await asAdmin(t);
  const attempts = (name) => db.prepare('SELECT failed_count FROM login_attempts WHERE username = ?').pluck().get(name);
  for (let i = 0; i < 3; i += 1) await api.call('session.login', { username: 'nuevo', password: 'mala-clave' });
  for (let i = 0; i < 2; i += 1) await api.call('session.login', { username: 'renombrado', password: 'mala-clave' });
  assert.deepEqual([attempts('nuevo'), attempts('renombrado')], [3, 2]);

  assert.equal(
    (await api.call('users.create', { fullName: 'Nuevo', username: 'nuevo', role: 'cajero', password: 'clave-123-x' })).ok,
    true,
  );
  assert.equal(attempts('nuevo'), undefined);

  // El cajero no tenía intentos: al tomar el nombre nuevo, los que había con ese nombre se descartan.
  assert.equal(api.call('users.update', { id: idOf(db, 'cajero'), fullName: 'Cajero', username: 'renombrado', role: 'cajero' }).ok, true);
  assert.equal(attempts('renombrado'), undefined);
  assert.equal(attempts('cajero'), undefined);
});

test('lo que hace el superadmin en la capa de datos no deja filas en la auditoría', async (t) => {
  const { db } = await preparedDb(t);
  const superadmin = { id: idOf(db, 'moises'), username: 'moises', role: 'superadmin' };
  const audits = auditRows(db).length;
  const created = await createUser(db, superadmin, { fullName: 'Ana', username: 'ana', role: 'cajero', password: 'clave-ana-1' });
  updateUser(db, superadmin, { id: created.id, fullName: 'Ana María', username: 'ana', role: 'cajero' });
  setUserActive(db, superadmin, { id: created.id, active: false });
  assert.equal(auditRows(db).length, audits);
});
