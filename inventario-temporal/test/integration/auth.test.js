import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, seed, startServer } from '../helpers.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { migrate } from '../../src/db/migrate.js';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateUser } from '../../src/services/users.js';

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
  const login = await c.login('SUPER', 'super12345');
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/);
  const me = await c.get('/api/auth/me');
  assert.equal(me.data.user.username, 'super');
  assert.equal(me.data.branches.length, 2);
  assert.equal(me.data.user.role, 'superadmin');
  // Una pestaña abierta con la versión 0.2 sigue leyendo los permisos de /api/auth/me.
  assert.equal(me.data.permissions['users.manage'], true);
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
  assert.equal(me.data.user.role, 'cashier');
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
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const created = await superadmin.post('/api/users', {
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
  const list = await superadmin.get('/api/users?q=bloqueo');
  assert.equal(list.data.items[0].locked, true);
  assert.equal((await superadmin.post(`/api/users/${created.data.id}/password`, { password: 'nueva1234' })).status, 200);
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
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const created = await superadmin.post('/api/users', {
    username: 'temporal',
    fullName: 'Temporal',
    role: 'cashier',
    branchId: data.b1,
    password: 'clave1234',
  });
  const c = client(server.baseUrl);
  await c.login('temporal', 'clave1234');
  const res = await superadmin.put(`/api/users/${created.data.id}`, {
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

test('siempre queda al menos un superadmin activo', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const self = { username: 'super', fullName: 'Superadmin' };
  const asCashier = await superadmin.put(`/api/users/${data.superadminId}`, { ...self, role: 'cashier', branchId: data.b1 });
  assert.equal(asCashier.status, 422);
  assert.match(asCashier.data.fields.role, /al menos un superadmin activo/);
  assert.equal((await superadmin.put(`/api/users/${data.superadminId}`, { ...self, role: 'admin' })).status, 422);
  const inactive = await superadmin.put(`/api/users/${data.superadminId}`, { ...self, role: 'superadmin', active: false });
  assert.equal(inactive.status, 422);
  assert.match(inactive.data.fields.active, /al menos un superadmin activo/);

  // Con otro superadmin activo, uno puede quitarse el rol.
  const second = await superadmin.post('/api/users', {
    username: 'super2',
    fullName: 'Segundo',
    role: 'superadmin',
    password: 'clave1234',
  });
  assert.equal(second.status, 201);
  const other = client(server.baseUrl);
  await other.login('super2', 'clave1234');
  const demoted = await other.put(`/api/users/${second.data.id}`, { username: 'super2', fullName: 'Segundo', role: 'admin' });
  assert.equal(demoted.status, 200);
  assert.equal(demoted.data.role, 'admin');
  assert.equal((await superadmin.put(`/api/users/${data.superadminId}`, { ...self, role: 'admin' })).status, 422);
});

test('dos superadmins que se desactivan a la vez no dejan cero', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const second = await superadmin.post('/api/users', {
    username: 'super3',
    fullName: 'Tercero',
    role: 'superadmin',
    password: 'clave1234',
  });
  const first = await db.pool.connect();
  const other = await db.pool.connect();
  try {
    await first.query('BEGIN');
    await other.query('BEGIN');
    await updateUser(first, { id: second.data.id }, second.data.id, {
      username: 'super3',
      fullName: 'Tercero',
      role: 'superadmin',
      active: false,
    });
    const racing = updateUser(other, { id: data.superadminId }, data.superadminId, {
      username: 'super',
      fullName: 'Superadmin',
      role: 'superadmin',
      active: false,
    });
    await first.query('COMMIT');
    await assert.rejects(racing, (error) => error.fields?.active?.includes('al menos un superadmin activo'));
  } finally {
    await other.query('ROLLBACK');
    first.release();
    other.release();
  }
  const { rows } = await db.pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'superadmin' AND active`);
  assert.equal(rows[0].n, 1);
});

test('usuarios duplicados y datos inválidos se rechazan por campo', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const dup = await superadmin.post('/api/users', {
    username: 'Caja',
    fullName: 'Otro',
    role: 'cashier',
    branchId: data.b1,
    password: 'clave1234',
  });
  assert.equal(dup.data.fields.username, 'Ya existe un usuario con ese nombre.');
  const bad = await superadmin.post('/api/users', { username: 'a', fullName: '', role: 'cashier', password: '1' });
  assert.deepEqual(Object.keys(bad.data.fields).sort(), ['branchId', 'fullName', 'password', 'username']);
});

test('sucursales, categorías y alertas desde administración', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const branch = await superadmin.post('/api/branches', { name: 'Sucursal C' });
  assert.equal(branch.status, 201);
  assert.equal((await superadmin.post('/api/branches', { name: 'sucursal c' })).status, 422);
  assert.equal((await superadmin.put(`/api/branches/${branch.data.id}`, { name: 'Sucursal C2', active: false })).data.active, false);
  assert.equal((await superadmin.get(`/api/inventory?branchId=${branch.data.id}`)).status, 404);
  assert.equal((await superadmin.post('/api/categories', { name: 'Higiene' })).status, 201);
  assert.equal((await superadmin.post('/api/categories', { name: '' })).status, 422);
  const bad = await superadmin.put('/api/settings', { expiryYellowDays: 10, expiryRedDays: 20, lowStockMin: 'abc' });
  assert.ok(bad.data.fields.expiryRedDays);
  assert.ok(bad.data.fields.lowStockMin);
  assert.equal((await superadmin.put('/api/settings', { expiryYellowDays: 60, expiryRedDays: 15, lowStockMin: '0' })).data.lowStockMin, 0);
  const ok = await superadmin.put('/api/settings', { expiryYellowDays: 60, expiryRedDays: 15, lowStockMin: '2.5' });
  assert.deepEqual(ok.data, { expiryYellowDays: 60, expiryRedDays: 15, lowStockMin: 2500 });
  const audit = await superadmin.get('/api/audit?pageSize=10');
  assert.equal(audit.data.items[0].action, 'settings_updated');
  assert.equal(audit.data.items[0].before.lowStockMin, 0);
  assert.equal(audit.data.items[1].before.expiryYellowDays, 90);
});

test('rechaza escrituras desde otro sitio y cuerpos que no son JSON', async () => {
  const c = client(server.baseUrl);
  const foreign = await c.post('/api/auth/login', { username: 'super', password: 'super12345' }, { Origin: 'https://otro-sitio.example' });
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
  const font = await fetch(`${server.baseUrl}/fonts/nunito-latin-400-normal.woff2`);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.equal((await font.arrayBuffer()).byteLength > 0, true);
  const worker = await (await fetch(`${server.baseUrl}/sw.js`)).text();
  for (const path of ['/favicon.svg', '/img/logo.svg']) {
    const svg = await fetch(`${server.baseUrl}${path}`);
    assert.equal(svg.status, 200, path);
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml', path);
    assert.match(await svg.text(), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-\d ]+"/, path);
    assert.ok(worker.includes(`"${path}"`), `${path} no está en la caché del service worker`);
  }
  assert.match(await (await fetch(`${server.baseUrl}/img/logo.svg`)).text(), /<title>Veterinaria Castro<\/title>/);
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

async function createCashier(superadmin, username, branchId = data.b1) {
  const res = await superadmin.post('/api/users', { username, fullName: username, role: 'cashier', branchId, password: 'clave1234' });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data;
}

test('intentos fallidos en paralelo también bloquean al usuario', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await createCashier(superadmin, 'paralelo');
  const c = client(server.baseUrl);
  const results = await Promise.all(
    Array.from({ length: 20 }, () => c.post('/api/auth/login', { username: 'paralelo', password: 'mala' })),
  );
  assert.ok(results.every((r) => r.status === 401 || r.status === 423));
  // Solo 5 contraseñas se llegan a revisar, aunque los intentos lleguen todos a la vez.
  assert.equal(results.filter((r) => r.status === 401).length, 5);
  const { rows } = await db.pool.query(`SELECT locked_until > now() AS locked FROM login_locks WHERE username = 'paralelo'`);
  assert.equal(rows[0].locked, true);
  assert.equal((await c.post('/api/auth/login', { username: 'paralelo', password: 'clave1234' })).status, 423);
});

test('Origin null, cookies y rutas mal codificadas responden sin error 500', async () => {
  const c = client(server.baseUrl);
  const nullOrigin = await c.post('/api/auth/login', { username: 'super', password: 'super12345' }, { Origin: 'null' });
  assert.equal(nullOrigin.status, 403);
  const spoofed = await c.post(
    '/api/auth/login',
    { username: 'super', password: 'super12345' },
    { Origin: 'https://otro-sitio.example', 'X-Forwarded-Host': 'otro-sitio.example' },
  );
  assert.equal(spoofed.status, 403);
  const host = new URL(server.baseUrl).host;
  assert.equal((await c.post('/api/auth/login', { username: 'super', password: 'super12345' }, { Origin: `http://${host}` })).status, 200);
  assert.equal((await fetch(`${server.baseUrl}/api/auth/me`, { headers: { Cookie: 'sid=%E0%A4%A' } })).status, 401);
  assert.equal((await c.get('/api/products/%E0%A4%A')).status, 404);
  assert.equal((await fetch(`${server.baseUrl}/%E0%A4%A`)).status, 200);
});

test('el cajero de una sucursal desactivada no entra, queda auditado y se puede editar y desactivar', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const branch = await superadmin.post('/api/branches', { name: 'Sucursal por cerrar' });
  const cashier = await createCashier(superadmin, 'cajero.cierre', branch.data.id);
  await superadmin.put(`/api/branches/${branch.data.id}`, { name: 'Sucursal por cerrar', active: false });
  const c = client(server.baseUrl);
  assert.equal((await c.post('/api/auth/login', { username: 'cajero.cierre', password: 'clave1234' })).status, 403);
  assert.ok((await auditActions()).includes('login_branch_inactive'));
  const body = { username: 'cajero.cierre', fullName: 'Cajero cierre', role: 'cashier', branchId: branch.data.id };
  assert.equal((await superadmin.put(`/api/users/${cashier.id}`, body)).status, 200);
  assert.equal((await superadmin.put(`/api/users/${cashier.id}`, { ...body, active: false })).data.active, false);
  assert.equal((await superadmin.put(`/api/users/${cashier.id}`, { ...body, active: true })).status, 404);
  const other = await createCashier(superadmin, 'cajero.mover');
  assert.equal((await superadmin.put(`/api/users/${other.id}`, { ...body, username: 'cajero.mover' })).status, 404);
});

test('la lista de usuarios después de la última página dice el total real', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const res = await superadmin.get('/api/users?page=50&pageSize=10');
  assert.deepEqual(res.data.items, []);
  assert.ok(res.data.total > 0);
});

test('crear una sucursal desde la terminal valida el nombre y queda en la auditoría', async () => {
  const run = (...args) =>
    promisify(execFile)(process.execPath, ['src/cli.js', ...args], { env: { ...process.env, DATABASE_URL: db.url } });
  const { stdout } = await run('create-branch', '  Sucursal Terminal  ');
  assert.match(stdout, /Sucursal creada: Sucursal Terminal \(/);
  const { rows } = await db.pool.query(
    `SELECT user_id, after_value FROM audit_log WHERE action = 'branch_created' ORDER BY id DESC LIMIT 1`,
  );
  assert.equal(rows[0].user_id, null);
  assert.equal(rows[0].after_value.name, 'Sucursal Terminal');
  await assert.rejects(run('create-branch', 'sucursal terminal'), (error) => /Ya existe una sucursal/.test(error.stderr));
  await assert.rejects(run('create-branch', ' '), (error) => /Ingresar el nombre/.test(error.stderr));
});

test('create-superadmin crea el superadmin desde la terminal; create-admin ya no existe', async () => {
  const run = (...args) =>
    promisify(execFile)(process.execPath, ['src/cli.js', ...args], {
      env: { ...process.env, DATABASE_URL: db.url, ADMIN_PASSWORD: 'terminal123' },
    });
  const { stdout } = await run('create-superadmin', 'Moises.Dev', 'Moises');
  assert.match(stdout, /Superadmin creado: Moises\.Dev \(/);
  const { rows } = await db.pool.query(`SELECT role, branch_id FROM users WHERE username = 'moises.dev'`);
  assert.deepEqual(rows[0], { role: 'superadmin', branch_id: null });
  const c = client(server.baseUrl);
  await c.login('moises.dev', 'terminal123');
  assert.equal((await c.get('/api/users')).status, 200);
  await assert.rejects(run('create-superadmin', 'moises.dev', 'Otro'), (error) => /Ya existe un registro/.test(error.stderr));
  await assert.rejects(
    run('create-admin', 'dueno2', 'Dueño'),
    (error) => error.code === 1 && /create-admin ahora se llama create-superadmin/.test(error.stdout),
  );
});

test('una petición que espera a otro usuario que el de la cookie se rechaza sin tocar nada', async () => {
  const c = client(server.baseUrl);
  await c.login('caja', 'caja12345');
  const me = (await c.get('/api/auth/me')).data.user;

  const same = await c.get(`/api/inventory?branchId=${data.b1}`, { 'X-User-Id': me.id });
  assert.equal(same.status, 200);

  const other = await c.post(
    '/api/operations/entry',
    { id: '00000000-0000-4000-8000-000000000001', productId: '00000000-0000-4000-8000-000000000002', quantity: '1', reason: 'Compra' },
    { 'X-User-Id': data.superadminId },
  );
  assert.equal(other.status, 409);
  assert.equal(other.data.code, 'user_changed');
  assert.match(other.data.error, /otro usuario/);

  // Los datos de la sesión también: así una pestaña que se quedó con el usuario anterior no lo toma por el nuevo.
  assert.equal((await c.get('/api/auth/me', { 'X-User-Id': data.superadminId })).status, 409);

  // Entrar y cerrar sesión no se rechazan: hay que poder salir y volver a entrar.
  const logout = await c.post('/api/auth/logout', {}, { 'X-User-Id': data.superadminId });
  assert.equal(logout.status, 200);
});

test('el bloqueo es por equipo: otra IP con la contraseña correcta sí entra', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await createCashier(superadmin, 'porequipo');
  const attacker = client(server.baseUrl);
  const fromAttacker = { 'X-Real-IP': '203.0.113.9' };
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await attacker.post('/api/auth/login', { username: 'porequipo', password: 'mala' }, fromAttacker)).status, 401);
  }
  const locked = await attacker.post('/api/auth/login', { username: 'porequipo', password: 'clave1234' }, fromAttacker);
  assert.equal(locked.status, 423);
  assert.match(locked.data.error, /bloqueado en este equipo/);

  const owner = client(server.baseUrl);
  const ok = await owner.post('/api/auth/login', { username: 'porequipo', password: 'clave1234' }, { 'X-Real-IP': '198.51.100.7' });
  assert.equal(ok.status, 200);
});

test('un usuario que no existe se bloquea igual, así el bloqueo no revela qué usuarios existen', async () => {
  const c = client(server.baseUrl);
  const from = { 'X-Real-IP': '203.0.113.10' };
  const statuses = [];
  for (let i = 0; i < 6; i += 1) statuses.push((await c.post('/api/auth/login', { username: 'noexiste', password: 'mala' }, from)).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 423]);
  const { rows } = await db.pool.query(`SELECT entity_id, user_id FROM audit_log WHERE action = 'login_locked' AND ip = '203.0.113.10'`);
  assert.deepEqual(rows, [{ entity_id: 'noexiste', user_id: null }]);
});

test('desde otra dirección del mismo bloque IPv6 el bloqueo sigue', async () => {
  const c = client(server.baseUrl);
  for (let i = 0; i < 5; i += 1) {
    await c.post('/api/auth/login', { username: 'caja', password: 'mala' }, { 'X-Real-IP': `2001:db8:1:2::${i + 1}` });
  }
  const res = await c.post('/api/auth/login', { username: 'caja', password: 'caja12345' }, { 'X-Real-IP': '2001:db8:1:2::99' });
  assert.equal(res.status, 423);
});

test('un usuario muy largo no se guarda entero en la auditoría', async () => {
  const c = client(server.baseUrl);
  const res = await c.post('/api/auth/login', { username: 'x'.repeat(5000), password: 'mala' }, { 'X-Real-IP': '203.0.113.11' });
  assert.equal(res.status, 401);
  const { rows } = await db.pool.query(`SELECT max(length(entity_id)) AS longest FROM audit_log WHERE action = 'login_failed'`);
  assert.ok(rows[0].longest <= 40, String(rows[0].longest));
});

async function lockFrom(c, username, ip) {
  for (let i = 0; i < 6; i += 1) await c.post('/api/auth/login', { username, password: 'mala' }, { 'X-Real-IP': ip });
}

test('bloqueado en 3 equipos, el usuario se bloquea en todos hasta que el superadmin le cambia la contraseña', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const user = await createCashier(superadmin, 'tresequipos');
  const c = client(server.baseUrl);
  await lockFrom(c, 'tresequipos', '192.0.2.1');
  await lockFrom(c, 'tresequipos', '192.0.2.2');
  // Con 2 equipos bloqueados, desde otro todavía entra.
  assert.equal(
    (await c.post('/api/auth/login', { username: 'tresequipos', password: 'clave1234' }, { 'X-Real-IP': '192.0.2.50' })).status,
    200,
  );
  await lockFrom(c, 'tresequipos', '192.0.2.3');

  const blocked = await c.post('/api/auth/login', { username: 'tresequipos', password: 'clave1234' }, { 'X-Real-IP': '198.51.100.20' });
  assert.equal(blocked.status, 423);
  assert.equal(blocked.data.code, 'blocked');
  assert.match(blocked.data.error, /bloqueado en todos los equipos/);
  const listed = (await superadmin.get('/api/users?pageSize=50')).data.items.find((u) => u.id === user.id);
  assert.equal(listed.blocked, true);
  const audit = await db.pool.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action IN ('user_blocked', 'login_blocked')`, [
    user.id,
  ]);
  assert.deepEqual(audit.rows.map((r) => r.action).sort(), ['login_blocked', 'user_blocked']);

  assert.equal((await superadmin.post(`/api/users/${user.id}/password`, { password: 'nueva12345' })).status, 200);
  assert.equal(
    (await c.post('/api/auth/login', { username: 'tresequipos', password: 'nueva12345' }, { 'X-Real-IP': '192.0.2.1' })).status,
    200,
  );
});

test('un usuario que no existe también se bloquea en todos los equipos', async () => {
  const c = client(server.baseUrl);
  for (const ip of ['192.0.2.11', '192.0.2.12', '192.0.2.13']) await lockFrom(c, 'fantasma', ip);
  const res = await c.post('/api/auth/login', { username: 'fantasma', password: 'mala' }, { 'X-Real-IP': '198.51.100.21' });
  assert.equal(res.status, 423);
  assert.equal(res.data.code, 'blocked');
});

test('unblock-user desbloquea desde la terminal al superadmin bloqueado en todos los equipos', async () => {
  const c = client(server.baseUrl);
  for (const ip of ['192.0.2.21', '192.0.2.22', '192.0.2.23']) await lockFrom(c, 'super', ip);
  assert.equal(
    (await c.post('/api/auth/login', { username: 'super', password: 'super12345' }, { 'X-Real-IP': '198.51.100.22' })).status,
    423,
  );
  const cli = (...args) =>
    promisify(execFile)(process.execPath, ['src/cli.js', ...args], { env: { ...process.env, DATABASE_URL: db.url } });
  const { stdout } = await cli('unblock-user', ' SUPER ');
  assert.match(stdout, /desbloqueado en todos los equipos: super$/m);
  assert.equal((await c.post('/api/auth/login', { username: 'super', password: 'super12345' }, { 'X-Real-IP': '192.0.2.21' })).status, 200);
  const audit = await db.pool.query(`SELECT user_id, after_value FROM audit_log WHERE action = 'user_unblocked' AND entity_id = $1`, [
    data.superadminId,
  ]);
  assert.deepEqual(audit.rows, [{ user_id: null, after_value: { username: 'super', blocked: false } }]);
  await assert.rejects(cli('unblock-user', 'noexiste'), /El usuario no existe/);
});

test('un equipo bloqueado sigue contando para el bloqueo total aunque después tenga otro intento o un acierto', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await createCashier(superadmin, 'cuentadia');
  const c = client(server.baseUrl);
  const login = (password, ip) => c.post('/api/auth/login', { username: 'cuentadia', password }, { 'X-Real-IP': ip });
  await lockFrom(c, 'cuentadia', '192.0.2.41');
  await lockFrom(c, 'cuentadia', '192.0.2.42');
  // Vencen los dos bloqueos: un intento más en uno y un acierto en el otro reinician su cuenta.
  await db.pool.query(`UPDATE login_locks SET locked_until = now() - interval '1 minute' WHERE username = 'cuentadia'`);
  assert.equal((await login('mala', '192.0.2.41')).status, 401);
  assert.equal((await login('clave1234', '192.0.2.42')).status, 200);
  await lockFrom(c, 'cuentadia', '192.0.2.43');
  const res = await login('clave1234', '198.51.100.40');
  assert.equal(res.status, 423);
  assert.equal(res.data.code, 'blocked');
});

test('los bloqueos de más de un día no cuentan para el bloqueo total', async () => {
  const c = client(server.baseUrl);
  await lockFrom(c, 'viejos', '192.0.2.51');
  await lockFrom(c, 'viejos', '192.0.2.52');
  await db.pool.query(`UPDATE login_lock_events SET locked_at = now() - interval '25 hours' WHERE username = 'viejos'`);
  await lockFrom(c, 'viejos', '192.0.2.53');
  const res = await c.post('/api/auth/login', { username: 'viejos', password: 'mala' }, { 'X-Real-IP': '198.51.100.50' });
  assert.notEqual(res.data.code, 'blocked');
});

test('el bloqueo total cierra las sesiones abiertas del usuario', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await createCashier(superadmin, 'consesion');
  const open = client(server.baseUrl);
  await open.login('consesion', 'clave1234');
  const c = client(server.baseUrl);
  for (const ip of ['192.0.2.61', '192.0.2.62', '192.0.2.63']) await lockFrom(c, 'consesion', ip);
  assert.equal((await open.get('/api/auth/me')).status, 401);
});

test('un nombre bloqueado antes de existir no bloquea al usuario que se crea con ese nombre', async () => {
  const c = client(server.baseUrl);
  for (const ip of ['192.0.2.71', '192.0.2.72', '192.0.2.73']) await lockFrom(c, 'futuro', ip);
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const user = await createCashier(superadmin, 'Futuro');
  assert.equal(user.blocked, false);
  assert.equal((await c.post('/api/auth/login', { username: 'futuro', password: 'clave1234' }, { 'X-Real-IP': '192.0.2.71' })).status, 200);
});

test('al cambiar el nombre de un usuario bloqueado, el bloqueo sigue con el nombre nuevo', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const user = await createCashier(superadmin, 'renombrar');
  const c = client(server.baseUrl);
  for (const ip of ['192.0.2.81', '192.0.2.82', '192.0.2.83']) await lockFrom(c, 'renombrar', ip);
  const renamed = await superadmin.put(`/api/users/${user.id}`, {
    username: 'renombrado',
    fullName: 'renombrar',
    role: 'cashier',
    branchId: data.b1,
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.equal(renamed.data.blocked, true);
  assert.equal(
    (await c.post('/api/auth/login', { username: 'renombrado', password: 'clave1234' }, { 'X-Real-IP': '198.51.100.80' })).status,
    423,
  );
  // El nombre viejo queda libre para otro usuario.
  assert.equal((await createCashier(superadmin, 'renombrar')).blocked, false);
  assert.equal((await superadmin.post(`/api/users/${user.id}/password`, { password: 'nueva12345' })).status, 200);
  const audit = await db.pool.query(
    `SELECT before_value, after_value FROM audit_log WHERE action = 'user_password_changed' AND entity_id = $1`,
    [user.id],
  );
  assert.deepEqual(audit.rows, [{ before_value: { blocked: true }, after_value: { blocked: false } }]);
});
