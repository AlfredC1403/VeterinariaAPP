import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { formatDate, todayLocal } from '../../public/js/shared/format.js';
import { addDays, fromIso, toIso } from '../../public/js/shared/calendar.js';

let db;
let server;
let data;
let cashier;
let superadmin;

const zone = TEST_CONFIG.timeZone;
const daysAgo = (days) => toIso(addDays(fromIso(todayLocal(zone)), -days));

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  cashier = client(server.baseUrl);
  superadmin = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  await superadmin.login('super', 'super12345');
});

after(async () => {
  await server.close();
  await db.drop();
});

async function createProduct(c = cashier, branchId = data.b1, overrides = {}) {
  const res = await c.post('/api/products', {
    branchId,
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

const entry = async (body) => {
  const res = await cashier.post('/api/operations/entry', { id: newId(), reason: 'Compra', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
};
const output = async (body) => {
  const res = await cashier.post('/api/operations/output', { id: newId(), reason: 'Venta', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
};
const correct = (operationId, body, c = cashier) =>
  c.post(`/api/operations/${operationId}/correct`, { id: newId(), voidId: newId(), correctionReason: 'Se digitó mal', ...body });
const stock = async (id) => (await cashier.get(`/api/products/${id}?branchId=${data.b1}`)).data.stock;
const operations = async (productId) =>
  (await cashier.get(`/api/operations?branchId=${data.b1}&productId=${productId}&pageSize=50`)).data.items;

describe('corregir una entrada', () => {
  test('anula la original y registra la corregida con la misma fecha y el mismo lote', async () => {
    const productId = await createProduct(cashier, data.b1, { tracksExpiry: true });
    const original = await entry({
      productId,
      quantity: '10',
      unitCost: '12.50',
      lotCode: 'L-1',
      expiresOn: '2099-01-01',
      operationDate: daysAgo(3),
    });
    const res = await correct(original, { quantity: '12.5', unitCost: '13.25', reason: 'Devolución', note: 'Factura 55' });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(await stock(productId), 12500);

    const ops = await operations(productId);
    const before = ops.find((o) => o.id === original);
    const fixed = ops.find((o) => o.id === res.data.id);
    const voided = ops.find((o) => o.id === res.data.voidId);
    assert.equal(before.correctedById, res.data.id);
    assert.ok(before.voided);
    assert.equal(fixed.correctsOperationId, original);
    assert.equal(fixed.occurredAt, before.occurredAt);
    assert.equal(formatDate(fixed.occurredAt, zone), daysAgo(3));
    assert.deepEqual(
      [fixed.quantity, fixed.unitCostCents, fixed.reason, fixed.note, fixed.lots],
      [12500, 1325, 'Devolución', 'Factura 55', 'L-1 (2099-01-01)'],
    );
    assert.equal(voided.reason, 'Corrección: Se digitó mal');
    assert.equal(voided.voidsOperationId, original);

    const audit = await db.pool.query(
      `SELECT before_value, after_value FROM audit_log WHERE action = 'operation_corrected' AND entity_id = $1`,
      [original],
    );
    assert.equal(audit.rows.length, 1);
    assert.deepEqual(audit.rows[0].before_value, {
      kind: 'entry',
      product: before.productName,
      quantity: '10.000',
      unitCostCents: 1250,
      reason: 'Compra',
      note: '',
    });
    assert.deepEqual(audit.rows[0].after_value, {
      correctionId: res.data.id,
      quantity: '12.500',
      unitCostCents: 1325,
      reason: 'Devolución',
      note: 'Factura 55',
      correctionReason: 'Se digitó mal',
    });
  });

  test('la cantidad corregida tiene que cubrir lo que ya salió del lote', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '10' });
    await output({ productId, quantity: '6.25' });
    const low = await correct(original, { quantity: '6', reason: 'Compra' });
    assert.equal(low.status, 422);
    assert.match(low.data.fields.quantity, /Ya salieron 6\.25 libras/);
    assert.equal(await stock(productId), 3750);
    const exact = await correct(original, { quantity: '6.25', reason: 'Compra' });
    assert.equal(exact.status, 201, JSON.stringify(exact.data));
    assert.equal(await stock(productId), 0);
  });

  test('sin cambios no guarda nada', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '2', unitCost: '5' });
    const res = await correct(original, { quantity: '2.000', unitCost: '5.00', reason: 'Compra', note: '  ' });
    assert.equal(res.status, 422);
    assert.match(res.data.error ?? res.data.message, /No hay cambios/);
    assert.equal((await operations(productId)).length, 1);
  });
});

describe('corregir una salida', () => {
  test('vuelve a repartir por vencimiento y cambia la existencia por la diferencia', async () => {
    const productId = await createProduct();
    await entry({ productId, quantity: '10' });
    const original = await output({ productId, quantity: '3' });
    const res = await correct(original, { quantity: '4.5', reason: 'Uso en consulta' });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(await stock(productId), 5500);
    const fixed = (await operations(productId)).find((o) => o.id === res.data.id);
    assert.deepEqual([fixed.kind, fixed.quantity, fixed.reason], ['output', -4500, 'Uso en consulta']);
  });

  test('no puede sacar más de lo que hay contando la salida original, y no deja nada a medias', async () => {
    const productId = await createProduct();
    await entry({ productId, quantity: '5' });
    const original = await output({ productId, quantity: '2' });
    const res = await correct(original, { quantity: '5.001', reason: 'Venta' });
    assert.equal(res.status, 422);
    assert.match(res.data.fields.quantity, /Disponible contando esta salida: 5 libras/);
    assert.equal(await stock(productId), 3000);
    const ops = await operations(productId);
    assert.equal(ops.length, 2);
    assert.equal(ops.find((o) => o.id === original).voided, null);
  });
});

describe('reglas de la corrección', () => {
  test('valida motivo, cantidad y el motivo de la corrección junto al campo', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '1' });
    const res = await correct(original, { quantity: '0', reason: 'Venta', correctionReason: ' ', unitCost: 'abc' });
    assert.equal(res.status, 422);
    assert.deepEqual(Object.keys(res.data.fields).sort(), ['correctionReason', 'quantity', 'reason', 'unitCost']);
  });

  test('no se corrige dos veces, ni una anulación, ni una operación anulada', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '4' });
    const first = await correct(original, { quantity: '5', reason: 'Compra' });
    assert.equal(first.status, 201);
    assert.equal((await correct(original, { quantity: '6', reason: 'Compra' })).status, 409);
    assert.equal((await correct(first.data.voidId, { quantity: '6', reason: 'Compra' })).status, 400);
    const again = await correct(first.data.id, { quantity: '6', reason: 'Compra' });
    assert.equal(again.status, 201, 'la corregida se puede volver a corregir');
    assert.equal(await stock(productId), 6000);
  });

  test('un reintento con el mismo id no duplica; otro uso del id se rechaza', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '4' });
    const body = { id: newId(), voidId: newId(), quantity: '3', reason: 'Compra', correctionReason: 'Error' };
    assert.equal((await cashier.post(`/api/operations/${original}/correct`, body)).status, 201);
    const retry = await cashier.post(`/api/operations/${original}/correct`, body);
    assert.equal(retry.status, 200);
    assert.equal(retry.data.duplicate, true);
    assert.equal(await stock(productId), 3000);
    const other = await entry({ productId, quantity: '1' });
    assert.equal((await cashier.post(`/api/operations/${other}/correct`, body)).status, 409);
    const sameIds = await cashier.post(`/api/operations/${other}/correct`, { ...body, id: newId(), voidId: undefined });
    assert.equal(sameIds.status, 400);
  });

  test('el cajero no corrige operaciones de otra sucursal', async () => {
    const productId = await createProduct(superadmin, data.b2);
    const res = await superadmin.post('/api/operations/entry', {
      id: newId(),
      branchId: data.b2,
      productId,
      quantity: '2',
      reason: 'Compra',
    });
    assert.equal((await correct(res.data.id, { quantity: '3', reason: 'Compra' })).status, 404);
    assert.equal((await correct(res.data.id, { quantity: '3', reason: 'Compra' }, superadmin)).status, 201);
  });

  test('una salida corregida que toma un lote vencido lo avisa', async () => {
    const productId = await createProduct(cashier, data.b1, { tracksExpiry: true });
    await entry({ productId, quantity: '3', lotCode: 'V', expiresOn: daysAgo(2) });
    const original = await output({ productId, quantity: '1' });
    const res = await correct(original, { quantity: '2', reason: 'Venta' });
    assert.equal(res.status, 201);
    assert.equal(res.data.usedExpired, true);
  });
});
