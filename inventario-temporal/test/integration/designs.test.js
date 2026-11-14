import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, seed, startServer } from '../helpers.js';

let db;
let server;

before(async () => {
  db = await createTestDatabase();
  await seed(db.pool);
  server = await startServer(db.pool);
});

after(async () => {
  await server.close();
  await db.drop();
});

test('el administrador y el superadmin ven la lista de diseños', async () => {
  for (const [username, password] of [
    ['dueno', 'dueno12345'],
    ['super', 'super12345'],
  ]) {
    const user = client(server.baseUrl);
    await user.login(username, password);
    const res = await user.get('/api/designs');
    assert.equal(res.status, 200, username);
    assert.deepEqual(
      res.data.items.map((d) => d.name),
      ['Actual', 'Terracota', 'Verde'],
    );
    assert.ok(res.data.items.every((d) => d.description));
  }
});

test('el cajero y quien no inició sesión no ven los diseños', async () => {
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  assert.equal((await cashier.get('/api/designs')).status, 403);
  assert.equal((await cashier.get('/api/designs/current')).status, 403);
  const anonymous = client(server.baseUrl);
  assert.equal((await anonymous.get('/api/designs')).status, 401);
  assert.equal((await anonymous.get('/api/designs/current')).status, 401);
});

test('un diseño se entrega como HTML en un sandbox que solo la app puede mostrar', async () => {
  const owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  const res = await owner.get('/api/designs/terracotta');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.match(res.data, /data-design="terracotta"/);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts;/);
  assert.ok(!csp.includes('allow-same-origin'), 'el boceto no debe tener el origen de la app');
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /default-src 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
});

test('un diseño que no existe responde 404 con un mensaje claro', async () => {
  const owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  for (const id of ['otro', '..%2F..%2Fpackage.json']) {
    const res = await owner.get(`/api/designs/${id}`);
    assert.equal(res.status, 404, id);
    assert.equal(res.data.error, 'Ese diseño no está disponible.');
  }
});

test('si el navegador pide HTML, un diseño que no se puede abrir responde una página legible y no JSON', async () => {
  const html = { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
  const owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const cases = [
    [client(server.baseUrl), '/api/designs/current', 401, 'La sesión terminó'],
    [cashier, '/api/designs/current', 403, ''],
    [owner, '/api/designs/otro', 404, 'Ese diseño no está disponible.'],
  ];
  for (const [user, path, status, message] of cases) {
    const res = await user.get(path, html);
    assert.equal(res.status, status, path);
    assert.match(res.headers.get('content-type'), /^text\/html/);
    assert.match(res.data, /<h1>No se pudo abrir el diseño<\/h1>/);
    assert.ok(res.data.includes(message), `${status} explica qué pasó`);
    assert.match(res.data, /href="\/#\/disenos"/);
    assert.match(res.headers.get('content-security-policy'), /sandbox allow-scripts;/);
  }
  // Con el diseño disponible, el mismo pedido recibe el boceto.
  const ok = await owner.get('/api/designs/green', html);
  assert.equal(ok.status, 200);
  assert.match(ok.data, /data-design="green"/);
});
