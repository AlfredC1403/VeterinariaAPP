import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { todayLocal } from '../../public/js/shared/format.js';

let db;
let server;
let data;
let cashier;
let superadmin;

const today = () => todayLocal(TEST_CONFIG.timeZone);
const plusDays = (days) => {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  cashier = client(server.baseUrl);
  superadmin = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  await superadmin.login('super', 'super12345');
  // Avisos de prueba: rojo 30 días, amarillo 90.
  await superadmin.put('/api/settings', { expiryYellowDays: '90', expiryRedDays: '30', lowStockMin: '1' });
});

after(async () => {
  await server.close();
  await db.drop();
});

async function product(c, branchId, name, overrides = {}) {
  const res = await c.post('/api/products', {
    branchId,
    name,
    categoryId: data.categoryId,
    unit: 'libra',
    allowsFraction: true,
    tracksExpiry: true,
    salePrice: '20',
    cost: '12.50',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}
const entry = (c, body) => c.post('/api/operations/entry', { id: newId(), reason: 'Compra', ...body });
const list = async (query = '') => (await cashier.get(`/api/batches/expiring?branchId=${data.b1}${query}`)).data;

describe('vencimientos', () => {
  before(async () => {
    const a = await product(cashier, data.b1, 'Vacuna triple');
    const b = await product(cashier, data.b1, 'Desparasitante');
    const c = await product(cashier, data.b1, 'Collar', { tracksExpiry: false });
    await entry(cashier, { productId: a, quantity: '2.5', lotCode: 'VEN', expiresOn: plusDays(-3) });
    await entry(cashier, { productId: a, quantity: '1', lotCode: 'HOY', expiresOn: today() });
    await entry(cashier, { productId: b, quantity: '4', lotCode: 'ROJO', expiresOn: plusDays(30) });
    await entry(cashier, { productId: b, quantity: '3', lotCode: 'AMARILLO', expiresOn: plusDays(31) });
    await entry(cashier, { productId: b, quantity: '5', lotCode: 'LEJOS', expiresOn: plusDays(400) });
    await entry(cashier, { productId: c, quantity: '6' });
    const gone = await entry(cashier, { productId: b, quantity: '1', lotCode: 'AGOTADO', expiresOn: plusDays(5) });
    await cashier.post('/api/operations/output', { id: newId(), productId: b, quantity: '1', reason: 'Venta' });
    assert.equal(gone.status, 201);
  });

  test('por defecto lista vencidos y los que vencen en los días del amarillo, del que vence antes, sin lotes agotados', async () => {
    const res = await list();
    assert.deepEqual(
      res.items.map((b) => [b.lotCode, b.daysLeft, b.expiryStatus]),
      [
        ['VEN', -3, 'expired'],
        ['HOY', 0, 'red'],
        ['ROJO', 30, 'red'],
        ['AMARILLO', 31, 'yellow'],
      ],
    );
    assert.equal(res.total, 4);
  });

  test('cada estado filtra su período y "todos" incluye los lejanos pero no los que no tienen fecha', async () => {
    const lots = async (status) => (await list(`&status=${status}`)).items.map((b) => b.lotCode);
    assert.deepEqual(await lots('expired'), ['VEN']);
    assert.deepEqual(await lots('red'), ['HOY', 'ROJO']);
    assert.deepEqual(await lots('yellow'), ['AMARILLO']);
    assert.deepEqual(await lots('all'), ['VEN', 'HOY', 'ROJO', 'AMARILLO', 'LEJOS']);
    assert.deepEqual(await lots('inventado'), ['VEN', 'HOY', 'ROJO', 'AMARILLO']);
  });

  test('busca por producto, código o lote, filtra por categoría y pagina', async () => {
    assert.deepEqual(
      (await list('&q=desparas')).items.map((b) => b.lotCode),
      ['ROJO', 'AMARILLO'],
    );
    assert.deepEqual(
      (await list('&q=amar')).items.map((b) => b.lotCode),
      ['AMARILLO'],
    );
    const otherCategory = (await db.pool.query(`SELECT id FROM categories WHERE id <> $1 LIMIT 1`, [data.categoryId])).rows[0].id;
    assert.equal((await list(`&categoryId=${otherCategory}`)).total, 0);
    const page2 = await list('&pageSize=10&page=2');
    assert.equal(page2.total, 4);
    assert.equal(page2.items.length, 0);
  });

  test('el valor al costo usa la existencia con decimales y redondea al centavo', async () => {
    const ven = (await list()).items.find((b) => b.lotCode === 'VEN');
    assert.equal(ven.stock, 2500);
    assert.equal(ven.valueCents, 3125);
  });

  test('descarga el CSV con los mismos filtros', async () => {
    const res = await cashier.get(`/api/export/expiring.csv?branchId=${data.b1}&status=red`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /lotes-por-vencer-/);
    const lines = res.data
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    assert.equal(lines[0], 'Código,Producto,Categoría,Unidad,Lote,Vence,Días para vencer,Existencia,Costo,Valor al costo');
    assert.equal(lines.length, 3);
    assert.equal(lines[1], `,Vacuna triple,Medicinas,libra,HOY,${today()},0,1,12.50,12.50`);
  });

  test('el cajero solo ve su sucursal', async () => {
    const other = await product(superadmin, data.b2, 'Producto B2');
    await entry(superadmin, { productId: other, branchId: data.b2, quantity: '1', lotCode: 'B2', expiresOn: plusDays(1) });
    const res = await cashier.get(`/api/batches/expiring?branchId=${data.b2}`);
    assert.ok(!res.data.items.some((b) => b.lotCode === 'B2'));
    const admin = await superadmin.get(`/api/batches/expiring?branchId=${data.b2}`);
    assert.deepEqual(
      admin.data.items.map((b) => b.lotCode),
      ['B2'],
    );
  });
});
