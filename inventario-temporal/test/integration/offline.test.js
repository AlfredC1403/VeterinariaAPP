import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { migrate } from '../../src/db/migrate.js';
import { formatDate, formatDateTime } from '../../public/js/shared/format.js';

const TZ = TEST_CONFIG.timeZone;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let db;
let server;
let data;
let superadmin;
let cashier;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  superadmin = client(server.baseUrl);
  cashier = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await cashier.login('caja', 'caja12345');
});

after(async () => {
  await server.close();
  await db.drop();
});

async function createProduct(overrides = {}) {
  const res = await cashier.post('/api/products', {
    branchId: data.b1,
    name: `Producto ${newId().slice(0, 8)}`,
    categoryId: data.categoryId,
    unit: 'libra',
    allowsFraction: true,
    tracksExpiry: false,
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const entry = (body) => cashier.post('/api/operations/entry', { id: newId(), reason: 'Compra', ...body });
const output = (body) => cashier.post('/api/operations/output', { id: newId(), reason: 'Venta', ...body });
const stock = async (id) => (await cashier.get(`/api/products/${id}?branchId=${data.b1}`)).data.stock;
const operations = async (query) => (await cashier.get(`/api/operations?branchId=${data.b1}&pageSize=50&${query}`)).data;

describe('hora real de las operaciones registradas sin conexión', () => {
  test('una entrada y una salida guardan la hora en que se hicieron y la de subida por separado', async () => {
    const id = await createProduct();
    const entryTime = ago(3 * 60 * MINUTE);
    const outputTime = ago(2 * 60 * MINUTE);
    const e = await entry({ productId: id, quantity: '10.5', occurredAt: entryTime });
    assert.equal(e.status, 201, JSON.stringify(e.data));
    assert.equal((await output({ productId: id, quantity: '2.25', occurredAt: outputTime })).status, 201);
    assert.equal(await stock(id), 8250);

    const list = await operations(`productId=${id}`);
    assert.deepEqual(
      list.items.map((op) => [op.kind, new Date(op.occurredAt).toISOString()]),
      [
        ['output', outputTime],
        ['entry', entryTime],
      ],
    );
    for (const op of list.items) assert.ok(Date.now() - new Date(op.createdAt).getTime() < MINUTE);

    const audit = await db.pool.query(`SELECT after_value FROM audit_log WHERE entity_id = $1`, [e.data.id]);
    assert.equal(audit.rows[0].after_value.occurredAt, entryTime);
  });

  test('sin hora usa la del servidor', async () => {
    const id = await createProduct();
    assert.equal((await entry({ productId: id, quantity: '1' })).status, 201);
    const [op] = (await operations(`productId=${id}`)).items;
    assert.equal(op.occurredAt, op.createdAt);
  });

  test('rechaza una hora adelantada más de 5 minutos y no guarda nada', async () => {
    const id = await createProduct();
    const future = new Date(Date.now() + 10 * MINUTE).toISOString();
    const res = await entry({ productId: id, quantity: '3', occurredAt: future });
    assert.equal(res.status, 422);
    assert.match(res.data.fields.occurredAt, /adelantada/);
    assert.equal(await stock(id), 0);
    assert.equal((await entry({ productId: id, quantity: '3', occurredAt: new Date(Date.now() + 2 * MINUTE).toISOString() })).status, 201);
  });

  test('rechaza una operación registrada hace más de 7 días, con un mensaje que dice qué hacer', async () => {
    const id = await createProduct();
    await entry({ productId: id, quantity: '5' });
    const res = await output({ productId: id, quantity: '1', occurredAt: ago(8 * DAY) });
    assert.equal(res.status, 422);
    assert.equal(
      res.data.fields.occurredAt,
      'La operación se registró hace más de 7 días y ya no se puede subir. Registrarla de nuevo con la fecha de hoy.',
    );
    assert.equal(await stock(id), 5000);
    assert.equal((await output({ productId: id, quantity: '1', occurredAt: ago(6 * DAY) })).status, 201);
  });

  test('rechaza una hora mal escrita', async () => {
    const id = await createProduct();
    for (const occurredAt of ['ayer', '2026-11-10', 1731264000000]) {
      const res = await entry({ productId: id, quantity: '1', occurredAt });
      assert.equal(res.status, 422);
      assert.match(res.data.fields.occurredAt, /no es válida/);
    }
  });

  test('reenviar una operación ya subida responde como duplicada aunque su hora ya sea antigua', async () => {
    const id = await createProduct();
    const body = { id: newId(), reason: 'Compra', productId: id, quantity: '2', occurredAt: ago(DAY) };
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 201);
    const again = await cashier.post('/api/operations/entry', { ...body, occurredAt: ago(30 * DAY) });
    assert.equal(again.status, 200);
    assert.equal(again.data.duplicate, true);
    assert.equal(await stock(id), 2000);
  });

  test('una salida que se sube cuando ya no hay existencia queda rechazada y respeta el lote que vence antes', async () => {
    const id = await createProduct({ tracksExpiry: true });
    await entry({ productId: id, quantity: '4', lotCode: 'TARDE', expiresOn: '2028-01-01' });
    await entry({ productId: id, quantity: '1', lotCode: 'PRONTO', expiresOn: '2027-01-01' });
    const late = await output({ productId: id, quantity: '6', occurredAt: ago(DAY) });
    assert.equal(late.status, 422);
    assert.equal(late.data.fields.quantity, 'No hay suficiente existencia. Disponible: 5 libras.');
    assert.equal((await output({ productId: id, quantity: '2', occurredAt: ago(DAY) })).status, 201);
    const product = (await cashier.get(`/api/products/${id}?branchId=${data.b1}`)).data;
    assert.deepEqual(
      product.batches.map((b) => [b.lotCode, b.stock]),
      [['TARDE', 3000]],
    );
  });

  test('los filtros de fecha y el CSV usan la fecha real, y el CSV agrega la hora de subida', async () => {
    const id = await createProduct({ name: 'Registrado sin conexión' });
    const occurredAt = ago(3 * DAY);
    const res = await entry({ productId: id, quantity: '7', occurredAt });
    const day = formatDate(occurredAt, TZ);
    const today = formatDate(new Date(), TZ);

    const onDay = await operations(`productId=${id}&from=${day}&to=${day}`);
    assert.deepEqual(
      onDay.items.map((op) => op.id),
      [res.data.id],
    );
    assert.equal((await operations(`productId=${id}&from=${today}&to=${today}`)).total, 0);

    const csv = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}`);
    const lines = csv.data.trim().split('\r\n');
    assert.match(lines[0], /,Operación,Anula a,Subida al servidor$/);
    const row = lines.find((line) => line.includes('Registrado sin conexión'));
    assert.ok(row.startsWith(`${formatDateTime(occurredAt, TZ)},Entrada,Compra,`), row);
    const uploaded = (await db.pool.query('SELECT created_at FROM operations WHERE id = $1', [res.data.id])).rows[0].created_at;
    assert.ok(row.endsWith(`,${res.data.id},,${formatDateTime(uploaded, TZ)}`), row);
    const dates = lines.slice(1).map((line) => line.slice(0, 16));
    assert.deepEqual(dates, [...dates].sort(), 'el CSV va en orden de fecha real');
  });

  test('una salida guardada sin conexión no se aplica si el cajero cambió de sucursal antes de subirla', async () => {
    const id = await createProduct();
    await entry({ productId: id, quantity: '2' });
    await superadmin.post('/api/operations/entry', { id: newId(), branchId: data.b2, productId: id, quantity: '2', reason: 'Compra' });
    const pending = { id: newId(), branchId: data.b1, productId: id, quantity: '0.5', reason: 'Venta', occurredAt: ago(MINUTE) };
    const cashierUser = { username: 'caja', fullName: 'Cajero A', role: 'cashier' };
    const moved = await superadmin.put(`/api/users/${data.cashierId}`, { ...cashierUser, branchId: data.b2 });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    try {
      const res = await output(pending);
      assert.equal(res.status, 409);
      assert.match(res.data.error, /no es la de este usuario/);
      assert.equal((await superadmin.get(`/api/products/${id}?branchId=${data.b1}`)).data.stock, 2000);
      assert.equal((await superadmin.get(`/api/products/${id}?branchId=${data.b2}`)).data.stock, 2000);
    } finally {
      await superadmin.put(`/api/users/${data.cashierId}`, { ...cashierUser, branchId: data.b1 });
    }
  });

  test('las anulaciones no aceptan hora: siempre usan la del servidor', async () => {
    const id = await createProduct();
    const e = await entry({ productId: id, quantity: '1', occurredAt: ago(DAY) });
    const voidId = newId();
    const res = await superadmin.post(`/api/operations/${e.data.id}/void`, { id: voidId, reason: 'Error', occurredAt: ago(2 * DAY) });
    assert.equal(res.status, 201);
    const row = (await db.pool.query('SELECT occurred_at, created_at FROM operations WHERE id = $1', [voidId])).rows[0];
    assert.equal(row.occurred_at.getTime(), row.created_at.getTime());
  });
});

describe('catálogo para trabajar sin conexión', () => {
  test('devuelve los productos activos de la sucursal con su existencia, sin precios', async () => {
    const id = await createProduct({ name: 'Catálogo activo', code: 'CAT-1', tracksExpiry: true });
    await entry({ productId: id, quantity: '2.5', expiresOn: '2027-05-01' });
    const inactive = await createProduct({ name: 'Catálogo inactivo' });
    const edit = await superadmin.put(`/api/products/${inactive}`, {
      branchId: data.b1,
      name: 'Catálogo inactivo',
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      active: false,
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.data));

    const res = await cashier.get(`/api/inventory/catalog?branchId=${data.b1}`);
    assert.equal(res.status, 200);
    const item = res.data.items.find((p) => p.id === id);
    assert.deepEqual(item, {
      id,
      code: 'CAT-1',
      name: 'Catálogo activo',
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      tracksExpiry: true,
      stock: 2500,
      lowStock: true,
      nextExpiry: '2027-05-01',
      expiryStatus: item.expiryStatus,
    });
    assert.ok(!res.data.items.some((p) => p.id === inactive));
  });

  test('el cajero recibe el catálogo de su sucursal aunque pida otra', async () => {
    const id = await createProduct();
    await entry({ productId: id, quantity: '3' });
    const res = await cashier.get(`/api/inventory/catalog?branchId=${data.b2}`);
    assert.equal(res.data.items.find((p) => p.id === id).stock, 3000);
    const other = await superadmin.get(`/api/inventory/catalog?branchId=${data.b2}`);
    assert.equal(other.data.items.find((p) => p.id === id).stock, 0);
    assert.equal((await client(server.baseUrl).get(`/api/inventory/catalog?branchId=${data.b1}`)).status, 401);
  });
});

describe('archivos para abrir la app sin conexión', () => {
  test('los archivos estáticos llevan ETag y responden 304 si el navegador ya los tiene', async () => {
    const first = await fetch(`${server.baseUrl}/img/logo.svg`);
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    assert.equal(first.headers.get('cache-control'), 'no-cache');
    await first.arrayBuffer();

    const again = await fetch(`${server.baseUrl}/img/logo.svg`, { headers: { 'If-None-Match': `W/"otro", ${etag}` } });
    assert.equal(again.status, 304);
    assert.equal(again.headers.get('etag'), etag);
    assert.equal((await again.arrayBuffer()).byteLength, 0);

    const changed = await fetch(`${server.baseUrl}/img/logo.svg`, { headers: { 'If-None-Match': 'W/"otro"' } });
    assert.equal(changed.status, 200);
    assert.ok((await changed.arrayBuffer()).byteLength > 0);

    const page = await fetch(`${server.baseUrl}/#/inicio`);
    assert.notEqual(page.headers.get('etag'), etag);
  });

  test('el service worker se entrega sin caché con la lista de archivos y sin rutas /api/', async () => {
    const res = await fetch(`${server.baseUrl}/sw.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const source = await res.text();
    assert.doesNotMatch(source, /__SHELL_/);
    const files = JSON.parse(/const FILES = (\[.*\]);/.exec(source)[1]);
    for (const file of [
      '/index.html',
      '/js/main.js',
      '/css/tokens.css',
      '/js/offline/store.js',
      '/fonts/nunito-latin-400-normal.woff2',
      '/img/logo.svg',
    ])
      assert.ok(files.includes(file), file);
    assert.ok(!files.includes('/sw.js'));
    assert.ok(files.every((file) => !file.startsWith('/api/')));
  });
});

// Datos con el esquema anterior a 004, que solo admite cajero y administrador.
async function legacySeed(pool) {
  const adminId = (
    await pool.query(`INSERT INTO users (username, full_name, password_hash, role) VALUES ('viejo', 'Viejo', 'x', 'admin') RETURNING id`)
  ).rows[0].id;
  const b1 = (await pool.query(`INSERT INTO branches (name) VALUES ('Sucursal A') RETURNING id`)).rows[0].id;
  const categoryId = (await pool.query(`SELECT id FROM categories WHERE name = 'Medicinas'`)).rows[0].id;
  return { adminId, b1, categoryId };
}

describe('migración 003', () => {
  test('copia la hora de creación a las operaciones existentes y las deja sin poder editarse', async () => {
    const legacy = await createTestDatabase({ migrations: false });
    const dir = await mkdtemp(join(tmpdir(), 'migraciones-'));
    try {
      const source = fileURLToPath(new URL('../../migrations/', import.meta.url));
      const all = (await readdir(source)).filter((f) => f.endsWith('.sql')).sort();
      for (const file of all.filter((f) => f < '003')) await copyFile(join(source, file), join(dir, file));
      await migrate(legacy.pool, dir + '/');
      const seeded = await legacySeed(legacy.pool);
      const product = (
        await legacy.pool.query(
          `INSERT INTO products (name, category_id, unit, created_by) VALUES ('Viejo', $1, 'unidad', $2) RETURNING id`,
          [seeded.categoryId, seeded.adminId],
        )
      ).rows[0].id;
      const opId = newId();
      await legacy.pool.query(
        `INSERT INTO operations (id, branch_id, product_id, kind, reason, user_id, created_at)
         VALUES ($1, $2, $3, 'entry', 'Compra', $4, '2026-10-01T15:30:00Z')`,
        [opId, seeded.b1, product, seeded.adminId],
      );

      assert.deepEqual((await migrate(legacy.pool)).slice(0, 1), ['003_operation_occurred_at.sql']);
      const row = (await legacy.pool.query('SELECT occurred_at FROM operations WHERE id = $1', [opId])).rows[0];
      assert.equal(row.occurred_at.toISOString(), '2026-10-01T15:30:00.000Z');
      const column = (
        await legacy.pool.query(
          `SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'operations' AND column_name = 'occurred_at'`,
        )
      ).rows[0];
      assert.equal(column.is_nullable, 'NO');
      assert.equal(column.column_default, 'now()');
      await assert.rejects(legacy.pool.query('UPDATE operations SET reason = $1 WHERE id = $2', ['x', opId]), /no admite cambios/);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await legacy.drop();
    }
  });
});
