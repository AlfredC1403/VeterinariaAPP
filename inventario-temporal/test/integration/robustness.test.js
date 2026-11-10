import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';
import { withTransaction } from '../../src/db/pool.js';
import { registerEntry, registerOutput, voidOperation } from '../../src/services/inventory.js';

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

async function createProduct(c, branchId) {
  const res = await c.post('/api/products', {
    branchId,
    name: `Producto ${newId().slice(0, 8)}`,
    categoryId: data.categoryId,
    unit: 'unidad',
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

const entryBody = (branchId, productId, quantity) => ({ id: newId(), branchId, productId, quantity, reason: 'Compra' });
const stockOf = async (c, productId, branchId) => (await c.get(`/api/products/${productId}?branchId=${branchId}`)).data.stock;

describe('anulación y salida al mismo tiempo', () => {
  test('no se traban: la salida espera a la anulación y las dos se guardan', async () => {
    const actor = { id: data.cashierId, role: 'cashier', branchId: data.b1, active: true };
    const productId = await createProduct(cashier, data.b1);
    await withTransaction(db.pool, (c) => registerEntry(c, actor, data.b1, { id: newId(), productId, quantity: '10', reason: 'Compra' }));
    const sold = newId();
    await withTransaction(db.pool, (c) =>
      registerOutput(c, actor, data.b1, { id: sold, productId, quantity: '2', reason: 'Venta' }, '2026-11-10'),
    );

    // La anulación se detiene con los lotes bloqueados; mientras tanto llega una salida del mismo producto.
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    let batchesLocked;
    const locked = new Promise((resolve) => (batchesLocked = resolve));
    const voiding = withTransaction(db.pool, (c) => {
      const paused = {
        async query(sql, params) {
          const result = await c.query(sql, params);
          if (/FROM batches WHERE product_id = \$1 AND branch_id = \$2 FOR UPDATE/.test(sql)) {
            batchesLocked();
            await gate;
          }
          return result;
        },
      };
      return voidOperation(paused, actor, sold, { id: newId(), reason: 'Se registró de más' });
    });
    await locked;
    const selling = withTransaction(db.pool, (c) =>
      registerOutput(c, actor, data.b1, { id: newId(), productId, quantity: '1', reason: 'Venta' }, '2026-11-10'),
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();

    const results = await Promise.allSettled([voiding, selling]);
    assert.deepEqual(
      results.map((r) => r.status),
      ['fulfilled', 'fulfilled'],
      results.map((r) => r.reason?.message).join(' | '),
    );
    assert.equal(await stockOf(cashier, productId, data.b1), 9000);
  });
});

describe('reintento de una operación ya guardada', () => {
  test('después de cambiar al cajero de sucursal responde que ya quedó registrada', async () => {
    const productId = await createProduct(cashier, data.b1);
    const body = entryBody(data.b1, productId, '4');
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 201);

    const moveCashier = (branchId) =>
      superadmin.put(`/api/users/${data.cashierId}`, { username: 'caja', fullName: 'Cajero A', role: 'cashier', branchId });
    const moved = await moveCashier(data.b2);
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    try {
      const again = client(server.baseUrl);
      await again.login('caja', 'caja12345');

      const replay = await again.post('/api/operations/entry', body);
      assert.equal(replay.status, 200, JSON.stringify(replay.data));
      assert.equal(replay.data.duplicate, true);
      const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM operations WHERE id = $1', [body.id]);
      assert.equal(rows[0].n, 1);

      // Una operación nueva de la sucursal anterior se sigue rechazando.
      const fresh = await again.post('/api/operations/entry', entryBody(data.b1, productId, '1'));
      assert.equal(fresh.status, 409);
      assert.equal(fresh.data.code, 'branch_changed');
    } finally {
      await moveCashier(data.b1);
      await cashier.login('caja', 'caja12345');
    }
  });

  test('un reintento con los uuid en mayúsculas cuenta como el mismo', async () => {
    const productId = await createProduct(cashier, data.b1);
    const body = { ...entryBody(data.b1, productId.toUpperCase(), '1') };
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 201);
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 200);
    const voidBody = { id: newId(), reason: 'Error' };
    assert.equal((await cashier.post(`/api/operations/${body.id}/void`, voidBody)).status, 201);
    const again = await cashier.post(`/api/operations/${body.id.toUpperCase()}/void`, voidBody);
    assert.equal(again.status, 200, JSON.stringify(again.data));
  });

  test('un id reutilizado en otro producto se rechaza', async () => {
    const first = await createProduct(cashier, data.b1);
    const second = await createProduct(cashier, data.b1);
    const body = entryBody(data.b1, first, '5');
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 201);
    const reused = await cashier.post('/api/operations/entry', { ...body, productId: second });
    assert.equal(reused.status, 409);
    assert.equal(await stockOf(cashier, second, data.b1), 0);
  });

  test('un id de anulación reutilizado en otra operación se rechaza y no la da por anulada', async () => {
    const productId = await createProduct(cashier, data.b1);
    const a = entryBody(data.b1, productId, '3');
    const b = entryBody(data.b1, productId, '2');
    await cashier.post('/api/operations/entry', a);
    await cashier.post('/api/operations/entry', b);
    const voidId = newId();
    assert.equal((await cashier.post(`/api/operations/${a.id}/void`, { id: voidId, reason: 'Error' })).status, 201);

    const same = await cashier.post(`/api/operations/${a.id}/void`, { id: voidId, reason: 'Error' });
    assert.equal(same.status, 200);
    assert.equal(same.data.duplicate, true);
    assert.equal(same.data.branchId, data.b1);

    const reused = await cashier.post(`/api/operations/${b.id}/void`, { id: voidId, reason: 'Error' });
    assert.equal(reused.status, 409);
    assert.equal(await stockOf(cashier, productId, data.b1), 2000);
  });
});

describe('caracteres de control en los textos', () => {
  test('se quitan de la nota y del lote en vez de fallar con un error del servidor', async () => {
    const productId = await createProduct(cashier, data.b1);
    const res = await cashier.post('/api/operations/entry', {
      ...entryBody(data.b1, productId, '1'),
      note: 'Caja\u0000 dañada\u0007',
      lotCode: 'L\u00001',
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const { rows } = await db.pool.query(
      'SELECT o.note, b.lot_code FROM operations o JOIN movements m ON m.operation_id = o.id JOIN batches b ON b.id = m.batch_id WHERE o.id = $1',
      [res.data.id],
    );
    assert.deepEqual(rows[0], { note: 'Caja dañada', lot_code: 'L1' });
  });

  test('la búsqueda también los quita y encuentra el producto', async () => {
    const productId = await createProduct(cashier, data.b1);
    const name = (await cashier.get(`/api/products/${productId}?branchId=${data.b1}`)).data.name;
    const q = encodeURIComponent(`${name.slice(0, 5)}\u0000${name.slice(5)}`);
    const res = await cashier.get(`/api/inventory?branchId=${data.b1}&q=${q}`);
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.data.items.map((i) => i.id),
      [productId],
    );
    assert.equal((await superadmin.get('/api/users?q=caj%00a')).status, 200);
  });

  test('también se quitan del usuario al iniciar sesión', async () => {
    const c = client(server.baseUrl);
    const res = await c.post('/api/auth/login', { username: 'caja\u0000', password: 'caja12345' });
    assert.equal(res.status, 200, JSON.stringify(res.data));
  });
});

describe('listas de administración', () => {
  test('Sucursales respeta el tamaño de página y usuarios con el mismo nombre no se repiten entre páginas', async () => {
    for (let i = 0; i < 3; i += 1) await superadmin.post('/api/branches', { name: `Paginada ${i}` });
    const first = await superadmin.get('/api/branches?pageSize=10&page=1');
    assert.equal(first.data.pageSize, 10);
    assert.equal(first.data.total, 5);

    for (let i = 0; i < 12; i += 1) {
      const res = await superadmin.post('/api/users', {
        username: `gemelo${i}`,
        fullName: 'Mismo Nombre',
        role: 'admin',
        password: 'clave12345',
      });
      assert.equal(res.status, 201, JSON.stringify(res.data));
    }
    const ids = [];
    for (const page of [1, 2]) {
      const res = await superadmin.get(`/api/users?q=gemelo&pageSize=10&page=${page}`);
      ids.push(...res.data.items.map((u) => u.id));
    }
    assert.equal(new Set(ids).size, 12);
  });
});
