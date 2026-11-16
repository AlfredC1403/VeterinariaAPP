import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeClock, loginReady, PASSWORDS, preparedDb } from './helpers.js';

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
