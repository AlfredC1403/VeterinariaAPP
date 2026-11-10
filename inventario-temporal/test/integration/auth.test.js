import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, seed, startServer } from '../helpers.js';
import { migrate } from '../../src/db/migrate.js';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let db;
let server;
let data;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
});

after(async () => {
  await server.close();
  await db.drop();
});

async function auditActions() {
  return (await db.pool.query('SELECT action FROM audit_log ORDER BY id')).rows.map((r) => r.action);
}

test('inicio de sesión correcto, datos de la sesión y cierre', async () => {
  const c = client(server.baseUrl);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  const login = await c.login('ADMIN', 'admin12345');
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/);
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.username, 'admin');
  assert.equal(me.data.branches.length, 2);
  assert.equal(me.data.permissions['inventory.void'], true);
  assert.equal(me.data.settings.expiryYellowDays, 90);
  assert.equal(me.data.settings.lowStockMin, 5000);
  assert.match(me.data.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((await c.post('/api/auth/logout')).status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  const actions = await auditActions();
  assert.ok(actions.includes('login'));
  assert.ok(actions.includes('logout'));
});

test('el cajero ve solo su sucursal', async () => {
  const c = client(server.baseUrl);
  await c.login('caja', 'caja12345');
  const me = await c.get('/api/auth/me');
  assert.deepEqual(
    me.data.branches.map((b) => b.id),
    [data.b1],
  );
  assert.equal(me.data.permissions['users.manage'], false);
});

test('credenciales incorrectas no dicen cuál dato falló y se auditan', async () => {
  const c = client(server.baseUrl);
  const wrongUser = await c.post('/api/auth/login', { username: 'nadie', password: 'x' });
  const wrongPass = await c.post('/api/auth/login', { username: 'caja', password: 'x' });
  assert.equal(wrongUser.status, 401);
  assert.equal(wrongUser.data.error, wrongPass.data.error);
  assert.equal((await c.post('/api/auth/login', { username: '', password: '' })).status, 400);
  assert.ok((await auditActions()).includes('login_failed'));
});

test('cinco intentos fallidos bloquean al usuario; cambiar la contraseña lo desbloquea', async () => {
  const admin = client(server.baseUrl);
  await admin.login('admin', 'admin12345');
  const created = await admin.post('/api/users', {
    username: 'bloqueo',
    fullName: 'Prueba Bloqueo',
    role: 'cashier',
    branchId: data.b1,
    password: 'clave1234',
  });
  assert.equal(created.status, 201);
  const c = client(server.baseUrl);
  for (let i = 0; i < 5; i += 1) assert.equal((await c.post('/api/auth/login', { username: 'bloqueo', password: 'mala' })).status, 401);
  const locked = await c.post('/api/auth/login', { username: 'bloqueo', password: 'clave1234' });
  assert.equal(locked.status, 423);
  assert.match(locked.data.error, /bloqueado/);
  const list = await admin.get('/api/users?q=bloqueo');
  assert.equal(list.data.items[0].locked, true);
  assert.equal((await admin.post(`/api/users/${created.data.id}/password`, { password: 'nueva1234' })).status, 200);
  await c.login('bloqueo', 'nueva1234');
});

test('la sesión se cierra por inactividad', async () => {
  const c = client(server.baseUrl);
  await c.login('caja', 'caja12345');
  await db.pool.query(`UPDATE sessions SET last_seen_at = now() - interval '31 minutes' WHERE ended_at IS NULL`);
  const res = await c.get('/api/auth/me');
  assert.equal(res.status, 401);
  assert.ok((await auditActions()).includes('session_expired'));
});

test('desactivar un usuario cierra sus sesiones y no lo deja entrar', async () => {
  const admin = client(server.baseUrl);
  await admin.login('admin', 'admin12345');
  const created = await admin.post('/api/users', {
    username: 'temporal',
    fullName: 'Temporal',
    role: 'cashier',
    branchId: data.b1,
    password: 'clave1234',
  });
  const c = client(server.baseUrl);
  await c.login('temporal', 'clave1234');
  const res = await admin.put(`/api/users/${created.data.id}`, {
    username: 'temporal',
    fullName: 'Temporal',
    role: 'cashier',
    branchId: data.b1,
    active: false,
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.active, false);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await c.post('/api/auth/login', { username: 'temporal', password: 'clave1234' })).status, 401);
});

test('no se puede dejar el sistema sin administradores activos', async () => {
  const admin = client(server.baseUrl);
  await admin.login('admin', 'admin12345');
  const res = await admin.put(`/api/users/${data.adminId}`, {
    username: 'admin',
    fullName: 'Administrador',
    role: 'cashier',
    branchId: data.b1,
  });
  assert.equal(res.status, 422);
  assert.match(res.data.fields.role, /al menos un administrador/);
});

test('usuarios duplicados y datos inválidos se rechazan por campo', async () => {
  const admin = client(server.baseUrl);
  await admin.login('admin', 'admin12345');
  const dup = await admin.post('/api/users', {
    username: 'Caja',
    fullName: 'Otro',
    role: 'cashier',
    branchId: data.b1,
    password: 'clave1234',
  });
  assert.equal(dup.data.fields.username, 'Ya existe un usuario con ese nombre.');
  const bad = await admin.post('/api/users', { username: 'a', fullName: '', role: 'cashier', password: '1' });
  assert.deepEqual(Object.keys(bad.data.fields).sort(), ['branchId', 'fullName', 'password', 'username']);
});

test('sucursales, categorías y alertas desde administración', async () => {
  const admin = client(server.baseUrl);
  await admin.login('admin', 'admin12345');
  const branch = await admin.post('/api/branches', { name: 'Sucursal C' });
  assert.equal(branch.status, 201);
  assert.equal((await admin.post('/api/branches', { name: 'sucursal c' })).status, 422);
  assert.equal((await admin.put(`/api/branches/${branch.data.id}`, { name: 'Sucursal C2', active: false })).data.active, false);
  assert.equal((await admin.get(`/api/inventory?branchId=${branch.data.id}`)).status, 404);
  assert.equal((await admin.post('/api/categories', { name: 'Higiene' })).status, 201);
  assert.equal((await admin.post('/api/categories', { name: '' })).status, 422);
  const bad = await admin.put('/api/settings', { expiryYellowDays: 10, expiryRedDays: 20, lowStockMin: '0' });
  assert.ok(bad.data.fields.expiryRedDays);
  assert.ok(bad.data.fields.lowStockMin);
  const ok = await admin.put('/api/settings', { expiryYellowDays: 60, expiryRedDays: 15, lowStockMin: '2.5' });
  assert.deepEqual(ok.data, { expiryYellowDays: 60, expiryRedDays: 15, lowStockMin: 2500 });
  const audit = await admin.get('/api/audit?pageSize=10');
  assert.equal(audit.data.items[0].action, 'settings_updated');
  assert.equal(audit.data.items[0].before.expiryYellowDays, 90);
});

test('rechaza escrituras desde otro sitio y cuerpos que no son JSON', async () => {
  const c = client(server.baseUrl);
  const foreign = await c.post('/api/auth/login', { username: 'admin', password: 'admin12345' }, { Origin: 'https://otro-sitio.example' });
  assert.equal(foreign.status, 403);
  const res = await fetch(`${server.baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(res.status, 415);
  const broken = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(broken.status, 400);
});

test('rutas inexistentes y archivos estáticos', async () => {
  assert.equal((await fetch(`${server.baseUrl}/api/nada`)).status, 404);
  assert.equal((await fetch(`${server.baseUrl}/api/auth/login`)).status, 405);
  const page = await fetch(`${server.baseUrl}/cualquier/ruta`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(await page.text(), /<div id="app">/);
  const css = await fetch(`${server.baseUrl}/css/tokens.css`);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const traversal = await fetch(`${server.baseUrl}/..%2f..%2fpackage.json`);
  assert.doesNotMatch(await traversal.text(), /"dependencies"/);
  assert.equal((await fetch(`${server.baseUrl}/`, { method: 'POST' })).status, 405);
});

test('registra errores del navegador', async () => {
  const res = await fetch(`${server.baseUrl}/api/client-errors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ screen: '#/inicio', message: 'prueba', stack: '' }),
  });
  assert.equal(res.status, 204);
});

test('una migración aplicada que cambió detiene el arranque', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  await writeFile(join(dir, '900_x.sql'), 'CREATE TABLE prueba_mig (id int);');
  assert.deepEqual(await migrate(db.pool, dir + '/'), ['900_x.sql']);
  assert.deepEqual(await migrate(db.pool, dir + '/'), []);
  await writeFile(join(dir, '900_x.sql'), 'CREATE TABLE prueba_mig (id bigint);');
  await assert.rejects(migrate(db.pool, dir + '/'), /ya estaba aplicada/);
});
