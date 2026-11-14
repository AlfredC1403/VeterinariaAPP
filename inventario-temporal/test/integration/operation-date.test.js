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
    // La hora sale de la misma base que created_at: queda exactamente 3 días antes (Honduras no cambia de hora).
    assert.equal(new Date(op.createdAt) - new Date(op.occurredAt), 3 * DAY);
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

  test('una salida de antes del vencimiento no cuenta como producto vencido', async () => {
    const res = await cashier.post('/api/products', {
      branchId: data.b1,
      name: `Vacuna ${newId().slice(0, 8)}`,
      categoryId: data.categoryId,
      unit: 'dosis',
      tracksExpiry: true,
    });
    const productId = res.data.id;
    assert.equal((await entry({ productId, quantity: '4', expiresOn: daysAgo(2) })).status, 201);
    const before = await output({ productId, quantity: '1', operationDate: daysAgo(5) });
    assert.equal(before.status, 201, JSON.stringify(before.data));
    assert.equal(before.data.usedExpired, false);
    assert.equal((await auditOf(before.data.id)).usedExpired, false);
    const sameDay = await output({ productId, quantity: '1', operationDate: daysAgo(2) });
    assert.equal(sameDay.data.usedExpired, false);
    const after = await output({ productId, quantity: '1', operationDate: daysAgo(1) });
    assert.equal(after.data.usedExpired, true);
    const now = await output({ productId, quantity: '1' });
    assert.equal(now.data.usedExpired, true);
  });

  test('Reportes cuenta la venta y la entrada en el día elegido, con decimales y redondeo', async () => {
    const owner = client(server.baseUrl);
    await owner.login('dueno', 'dueno12345');
    const res = await cashier.post('/api/products', {
      branchId: data.b1,
      name: `Alimento ${newId().slice(0, 8)}`,
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      tracksExpiry: false,
      salePrice: '38.75',
      cost: '20.10',
    });
    const productId = res.data.id;
    assert.equal((await entry({ productId, quantity: '5.5', unitCost: '20.10', operationDate: daysAgo(11) })).status, 201);
    assert.equal((await output({ productId, quantity: '2.25', operationDate: daysAgo(10) })).status, 201);

    const report = async (day) => (await owner.get(`/api/reports/movements?from=${day}&to=${day}&branchId=${data.b1}`)).data;
    const entryDay = await report(daysAgo(11));
    assert.equal(entryDay.byBranch[data.b1].entries, 1);
    // 5.5 × L 20.10 = L 110.55
    assert.equal(entryDay.byBranch[data.b1].entryCostCents, 11055);
    const saleDay = await report(daysAgo(10));
    assert.equal(saleDay.byBranch[data.b1].outputs.Venta, 1);
    // 2.25 × L 38.75 = L 87.1875, se redondea a L 87.19
    assert.equal(saleDay.byBranch[data.b1].saleCents, 8719);
    assert.deepEqual(saleDay.sales, [{ period: daysAgo(10), saleCents: 8719, sales: 1 }]);
    assert.equal((await cashier.get(`/api/products/${productId}?branchId=${data.b1}`)).data.stock, 3250);
  });

  test('una hora sin conexión inválida se informa sola, sin revisar la fecha', async () => {
    const productId = await createProduct();
    const res = await entry({ productId, occurredAt: 'mal', operationDate: 'tambien-mal' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.occurredAt);
    assert.equal(res.data.fields.operationDate, undefined);
  });
});
