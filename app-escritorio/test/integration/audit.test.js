import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeClock, loginReady, PASSWORDS, preparedDb } from './helpers.js';
import { recordAudit } from '../../src/main/audit.js';

const idOf = (db, username) => db.prepare('SELECT id FROM users WHERE username = ?').pluck().get(username);

test('la consulta de la auditoría filtra por persona, acción y fechas locales, de la más nueva a la más vieja', async (t) => {
  const clock = fakeClock('2026-11-15T05:30:00.000Z'); // 2026-11-14 23:30 en Honduras
  const { db, api, sessions } = await preparedDb(t, { clock });
  await loginReady(sessions, 'cajero');
  clock.advance(60); // 2026-11-15 00:30 en Honduras
  api.call('session.logout');
  await api.call('session.login', { username: 'nadie', password: 'x' });
  await loginReady(sessions, 'administrador');

  const all = api.call('audit.list', {}).value;
  assert.equal(all.total, 8);
  assert.equal(all.rows[0].action, 'password_changed');
  assert.equal(all.rows[0].actionLabel, 'Cambio de clave');
  assert.equal(all.rows.at(-1).action, 'user_created');
  assert.equal(all.rows.at(-1).userName, 'Soporte técnico');
  assert.equal(all.rows.at(-1).targetName, 'Administrador');

  const unknown = all.rows.find((r) => r.action === 'login_failed');
  assert.deepEqual([unknown.userName, unknown.typedUsername], [null, 'nadie']);

  const cashier = api.call('audit.list', { userId: idOf(db, 'cajero') }).value;
  assert.deepEqual(
    cashier.rows.map((r) => r.action),
    ['logout', 'password_changed', 'login'],
  );
  assert.equal(api.call('audit.list', { action: 'logout' }).value.total, 1);
  assert.equal(api.call('audit.list', { from: '2026-11-15', to: '2026-11-15' }).value.total, 4);
  assert.equal(api.call('audit.list', { to: '2026-11-14' }).value.total, 4);
  assert.equal(api.call('audit.list', { from: '2026-11-16' }).value.total, 0);
});

test('los filtros no válidos responden con un mensaje junto al campo', async (t) => {
  const { api, sessions } = await preparedDb(t);
  await loginReady(sessions, 'administrador');
  const cases = [
    [{ userId: 'x' }, 'userId'],
    [{ action: 'inventada' }, 'action'],
    [{ action: '__proto__' }, 'action'],
    [{ from: '2026-02-30' }, 'from'],
    [{ to: 'ayer' }, 'to'],
    [{ from: '2026-11-15', to: '2026-11-14' }, 'to'],
  ];
  for (const [args, field] of cases) assert.equal(api.call('audit.list', args).field, field, JSON.stringify(args));
  assert.equal(api.call('audit.list', { pageSize: 10, page: 1 }).value.pageSize, 10);
});

test('el superadmin no aparece en la auditoría ni en sus filtros; el cajero no la puede consultar', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  await loginReady(sessions, 'moises', PASSWORDS.superadmin);
  const options = api.call('audit.options').value;
  assert.ok(options.users.every((u) => u.username !== 'moises'));
  assert.ok(options.actions.some((a) => a.value === 'login'));
  assert.equal(api.call('audit.list', { userId: idOf(db, 'moises') }).value.total, 0);
  assert.doesNotMatch(JSON.stringify(api.call('audit.list', { pageSize: 50 }).value), /moises|Superadmin/);

  await loginReady(sessions, 'cajero');
  assert.equal(api.call('audit.list', {}).code, 'forbidden');
  assert.equal(api.call('audit.options').code, 'forbidden');
});

test('un intento fallido con el usuario del superadmin se ve como uno con un usuario no válido', async (t) => {
  const { api, sessions } = await preparedDb(t);
  await api.call('session.login', { username: 'moises', password: 'equivocada' });
  await api.call('session.login', { username: 'MOISES', password: 'equivocada' });
  for (const [username, password] of [
    ['administrador', undefined],
    ['moises', PASSWORDS.superadmin],
  ]) {
    await loginReady(sessions, username, password);
    const failed = api.call('audit.list', { action: 'login_failed' }).value;
    assert.equal(failed.total, 2, username);
    for (const r of failed.rows) assert.deepEqual([r.userName, r.typedUsername], [null, '(usuario no válido)'], username);
    assert.doesNotMatch(JSON.stringify(api.call('audit.list', { pageSize: 50 }).value), /moises/i, username);
    api.call('session.logout');
  }
});

test('Persona y Afectado salen por identificador y con el nombre de hoy; el detalle guarda el de entonces', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  await loginReady(sessions, 'administrador');
  const admin = idOf(db, 'administrador');
  const created = await api.call('users.create', { fullName: 'Administrador', username: 'otro', role: 'cajero', password: 'clave-otro-1' });
  assert.equal(created.ok, true, created.message);
  const id = created.value.id;
  assert.equal(api.call('users.update', { id, fullName: 'Luis Pérez', username: 'otro', role: 'cajero' }).ok, true);

  const rows = api.call('audit.list', { action: 'user_created', userId: admin }).value.rows;
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].userId, rows[0].targetId, rows[0].targetName], [admin, id, 'Luis Pérez']);
  assert.equal(rows[0].after.fullName, 'Administrador');
  const updated = api.call('audit.list', { action: 'user_updated' }).value.rows[0];
  assert.deepEqual([updated.targetId, updated.before.fullName, updated.after.fullName], [id, 'Administrador', 'Luis Pérez']);
});

test('la lista se pagina, ajusta una página que ya no existe y desempata por el orden de registro', async (t) => {
  const { db, api, sessions } = await preparedDb(t);
  await loginReady(sessions, 'administrador');
  const before = api.call('audit.list', {}).value.total;
  const at = new Date('2030-01-01T12:00:00.000Z');
  const ids = [];
  for (let i = 0; i < 12; i += 1) {
    recordAudit(db, { username: `x${i}`, action: 'login_failed', at });
    ids.push(db.prepare('SELECT max(id) FROM audit_log').pluck().get());
  }
  const total = before + 12;
  const first = api.call('audit.list', { pageSize: 10, page: 1 }).value;
  assert.deepEqual(
    first.rows.map((r) => r.id),
    ids.slice(2).reverse(),
    'misma fecha y hora: el más nuevo primero',
  );
  const second = api.call('audit.list', { pageSize: 10, page: 2 }).value;
  assert.deepEqual([second.page, second.rows[0].id, second.rows[1].id], [2, ids[1], ids[0]]);
  const last = Math.ceil(total / 10);
  const past = api.call('audit.list', { pageSize: 10, page: 99 }).value;
  assert.deepEqual([past.page, past.total, past.rows.length], [last, total, total - (last - 1) * 10]);
  assert.equal(api.call('audit.list', { userId: 99999 }).value.total, 0);
});
