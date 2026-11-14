import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { formatDate, formatTime, todayLocal } from '../../public/js/shared/format.js';
import { addDays, fromIso, toIso } from '../../public/js/shared/calendar.js';

let db;
let server;
let data;
let cashier;

const DAY = 86_400_000;
const zone = TEST_CONFIG.timeZone;
const localDate = (iso) => formatDate(iso, zone);
const daysAgo = (days, from = todayLocal(zone)) => toIso(addDays(fromIso(from), -days));

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
});

after(async () => {
  await server.close();
  await db.drop();
});

async function createProduct() {
  const res = await cashier.post('/api/products', {
    branchId: data.b1,
    name: `Producto ${newId().slice(0, 8)}`,
    categoryId: data.categoryId,
    unit: 'libra',
    allowsFraction: true,
    tracksExpiry: false,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

const entry = (body) => cashier.post('/api/operations/entry', { id: newId(), reason: 'Compra', quantity: '2.5', ...body });
const output = (body) => cashier.post('/api/operations/output', { id: newId(), reason: 'Venta', quantity: '1.25', ...body });
const operations = async (query) => (await cashier.get(`/api/operations?branchId=${data.b1}&pageSize=50&${query}`)).data.items;
const auditOf = async (id) => (await db.pool.query(`SELECT after_value FROM audit_log WHERE entity_id = $1`, [id])).rows[0].after_value;

describe('fecha de la operación', () => {
  test('una entrada de otro día queda en ese día, a la hora en que se registró', async () => {
    const productId = await createProduct();
    const day = daysAgo(3);
    const res = await entry({ productId, operationDate: day });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const [op] = await operations(`productId=${productId}`);
    assert.equal(localDate(op.occurredAt), day);
    assert.equal(formatTime(op.occurredAt, zone), formatTime(op.createdAt, zone));
    assert.ok(Date.now() - new Date(op.createdAt).getTime() < 60_000);
    assert.equal((await operations(`from=${day}&to=${day}&productId=${productId}`)).length, 1);
    assert.equal((await operations(`from=${todayLocal(zone)}&productId=${productId}`)).length, 0);
    const audit = await auditOf(res.data.id);
    assert.equal(audit.operationDate, day);
    assert.equal(audit.occurredAt, null);
  });

  test('una salida de otro día descuenta la existencia de hoy igual', async () => {
    const productId = await createProduct();
    await entry({ productId, quantity: '5.5' });
    const res = await output({ productId, operationDate: daysAgo(1) });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal((await cashier.get(`/api/products/${productId}?branchId=${data.b1}`)).data.stock, 4250);
    const [op] = await operations(`productId=${productId}&kind=output`);
    assert.equal(localDate(op.occurredAt), daysAgo(1));
    assert.equal((await auditOf(res.data.id)).operationDate, daysAgo(1));
  });

  test('con la fecha de hoy se guarda como sin fecha', async () => {
    const productId = await createProduct();
    const res = await entry({ productId, operationDate: todayLocal(zone) });
    assert.equal(res.status, 201);
    const [op] = await operations(`productId=${productId}`);
    assert.equal(op.occurredAt, op.createdAt);
    assert.equal((await auditOf(res.data.id)).operationDate, null);
  });

  test('acepta hasta 31 días atrás y rechaza 32, una fecha futura o mal escrita, sin guardar nada', async () => {
    const productId = await createProduct();
    assert.equal((await entry({ productId, operationDate: daysAgo(31) })).status, 201);
    for (const operationDate of [daysAgo(32), daysAgo(-1), '2026-02-30', 'ayer']) {
      const res = await entry({ productId, operationDate });
      assert.equal(res.status, 422, operationDate);
      assert.ok(res.data.fields.operationDate, operationDate);
      const out = await output({ productId, operationDate });
      assert.equal(out.status, 422, operationDate);
      assert.ok(out.data.fields.operationDate, operationDate);
    }
    assert.equal((await operations(`productId=${productId}`)).length, 1);
  });

  test('sin conexión el límite se cuenta desde el día en que se registró, y la hora es la de ese momento', async () => {
    const productId = await createProduct();
    const recordedAt = new Date(Date.now() - 3 * DAY).toISOString();
    const recordedOn = localDate(recordedAt);
    const res = await entry({ productId, occurredAt: recordedAt, operationDate: daysAgo(31, recordedOn) });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const [op] = await operations(`productId=${productId}`);
    assert.equal(localDate(op.occurredAt), daysAgo(31, recordedOn));
    assert.equal(formatTime(op.occurredAt, zone), formatTime(recordedAt, zone));
    const audit = await auditOf(res.data.id);
    assert.equal(audit.occurredAt, recordedAt);
    assert.equal(audit.operationDate, daysAgo(31, recordedOn));

    const late = await entry({ productId, occurredAt: recordedAt, operationDate: daysAgo(32, recordedOn) });
    assert.equal(late.status, 422);
    // Posterior al día en que se registró, aunque ya haya pasado.
    const ahead = await entry({ productId, occurredAt: recordedAt, operationDate: daysAgo(-1, recordedOn) });
    assert.equal(ahead.status, 422);
    assert.ok(ahead.data.fields.operationDate);
  });

  test('una hora sin conexión inválida se informa sola, sin revisar la fecha', async () => {
    const productId = await createProduct();
    const res = await entry({ productId, occurredAt: 'mal', operationDate: 'tambien-mal' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.occurredAt);
    assert.equal(res.data.fields.operationDate, undefined);
  });
});
