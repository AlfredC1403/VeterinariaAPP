import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, fakeClock, loginReady, PASSWORDS, preparedDb } from './helpers.js';
import { MAX_FAILED_ATTEMPTS } from '../../src/main/auth/sessions.js';

async function asAdmin(t, options) {
  const ctx = await preparedDb(t, options);
  const { user } = await loginReady(ctx.sessions, 'administrador');
  return { ...ctx, admin: user };
}

const idOf = (db, username) => db.prepare('SELECT id FROM users WHERE username = ?').pluck().get(username);
const lastAudit = (db) => auditRows(db).at(-1);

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
    [{ fullName: 'Ana López', username: 'Cajero', role: 'cajero', password: '12345678' }, 'username', /Ya existe/],
    [{ fullName: 'Ana López', username: 'moises', role: 'cajero', password: '12345678' }, 'username', /Ya existe/],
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

test('cambiar datos guarda antes y después; el propio puesto no se cambia y queda al menos un administrador', async (t) => {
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
  // Con luis como segundo administrador, se le puede quitar el puesto; si luego queda uno solo, no.
  assert.equal(api.call('users.update', { id: cashier, fullName: 'Luis Pérez', username: 'luis', role: 'cajero' }).ok, true);
  assert.equal(api.call('users.update', { id: cashier, fullName: 'Luis', username: 'administrador', role: 'cajero' }).field, 'username');
  for (const id of [idOf(db, 'moises'), idOf(db, 'soporte'), 9999, -1, '2', null]) {
    const response = api.call('users.update', { id, fullName: 'X', username: 'xxx', role: 'cajero' });
    assert.equal(response.message, 'No se encontró el usuario. Volver a cargar la lista.', String(id));
  }
});

test('desactivar y activar: no el propio usuario ni el último administrador, y el desactivado pierde el acceso', async (t) => {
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

  const second = await api.call('users.create', { fullName: 'Otra', username: 'otra', role: 'administrador', password: 'clave-otra-1' });
  assert.equal(api.call('users.setActive', { id: second.value.id, active: false }).ok, true);
  // Un administrador desactivado no cuenta: el único activo sigue siendo quien entró.
  assert.match(
    api.call('users.update', { id: admin.id, fullName: 'A', username: 'administrador', role: 'cajero' }).message,
    /propio puesto/,
  );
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
  assert.equal(lastAudit(db).action, 'password_reset');
  assert.equal(lastAudit(db).after_value, null);
  assert.equal(api.call('users.list', {}).value.rows.find((r) => r.username === 'cajero').lockedUntil, null);
  const login = await api.call('session.login', { username: 'cajero', password: 'temporal-123' });
  assert.equal(login.value.user.mustChangePassword, true);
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
