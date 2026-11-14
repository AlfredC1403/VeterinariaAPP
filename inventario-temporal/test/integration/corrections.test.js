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
    assert.equal(
      low.data.fields.quantity,
      'La cantidad corregida tiene que ser de al menos 6.25 libras, porque ya salió parte de este lote.',
    );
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
    assert.equal(res.data.error, 'No hay cambios para guardar. Cambiar la cantidad, el costo, el motivo o la nota.');
    assert.equal((await operations(productId)).length, 1);
  });

  test('sin cambios en una entrada sin costo tampoco guarda nada', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '1.5', note: 'Caja 3' });
    const res = await correct(original, { quantity: '1.5', unitCost: '', reason: 'Compra', note: 'Caja 3' });
    assert.equal(res.status, 422);
    assert.match(res.data.error, /^No hay cambios/);
    const withCost = await correct(original, { quantity: '1.5', unitCost: '0.01', reason: 'Compra', note: 'Caja 3' });
    assert.equal(withCost.status, 201, 'agregar un costo que faltaba sí es un cambio');
  });

  test('una entrada con un lote que tuvo otras entradas exige el mínimo que deja el lote en cero', async () => {
    const productId = await createProduct(cashier, data.b1, { tracksExpiry: true });
    const first = await entry({ productId, quantity: '4', lotCode: 'M-1', expiresOn: '2099-05-01' });
    await entry({ productId, quantity: '3', lotCode: 'M-1', expiresOn: '2099-05-01' });
    await output({ productId, quantity: '5.5' });
    const low = await correct(first, { quantity: '2.4', reason: 'Compra' });
    assert.equal(
      low.data.fields?.quantity,
      'La cantidad corregida tiene que ser de al menos 2.5 libras, porque ya salió parte de este lote.',
    );
    assert.equal((await correct(first, { quantity: '2.5', reason: 'Compra' })).status, 201);
    assert.equal(await stock(productId), 0);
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

describe('salida repartida en dos lotes', () => {
  const lotsOf = async (productId, id) =>
    (await operations(productId))
      .find((o) => o.id === id)
      .lots.split(', ')
      .sort()
      .join(', ');
  const batchStock = async (productId) =>
    Object.fromEntries((await cashier.get(`/api/products/${productId}?branchId=${data.b1}`)).data.batches.map((b) => [b.lotCode, b.stock]));

  test('cambiar solo la nota deja los mismos lotes, aunque después entró uno que vence antes', async () => {
    const productId = await createProduct(cashier, data.b1, { tracksExpiry: true });
    await entry({ productId, quantity: '2.25', lotCode: 'A', expiresOn: '2098-01-01' });
    await entry({ productId, quantity: '5', lotCode: 'B', expiresOn: '2099-01-01' });
    const original = await output({ productId, quantity: '4' });
    assert.equal(await lotsOf(productId, original), 'A (2098-01-01), B (2099-01-01)');
    await entry({ productId, quantity: '3', lotCode: 'C', expiresOn: '2097-01-01' });

    const noteOnly = await correct(original, { quantity: '4', reason: 'Venta', note: 'Cliente frecuente' });
    assert.equal(noteOnly.status, 201, JSON.stringify(noteOnly.data));
    assert.equal(await lotsOf(productId, noteOnly.data.id), 'A (2098-01-01), B (2099-01-01)');
    assert.deepEqual(await batchStock(productId), { C: 3000, B: 3250 });

    const less = await correct(noteOnly.data.id, { quantity: '3.1', reason: 'Venta' });
    assert.equal(less.status, 201, JSON.stringify(less.data));
    assert.equal(await lotsOf(productId, less.data.id), 'A (2098-01-01), B (2099-01-01)');
    assert.deepEqual(await batchStock(productId), { C: 3000, B: 4150 });

    // Solo lo que pasa de la cantidad original sale del lote que vence antes.
    const more = await correct(less.data.id, { quantity: '4.6', reason: 'Venta' });
    assert.equal(more.status, 201, JSON.stringify(more.data));
    assert.equal(await lotsOf(productId, more.data.id), 'A (2098-01-01), B (2099-01-01), C (2097-01-01)');
    assert.deepEqual(await batchStock(productId), { C: 1500, B: 4150 });
    assert.equal(await stock(productId), 5650);
  });

  test('sin cambios en una salida no guarda nada y el aviso no habla de costo', async () => {
    const productId = await createProduct();
    await entry({ productId, quantity: '3' });
    const original = await output({ productId, quantity: '1.75', note: 'Mostrador' });
    const res = await correct(original, { quantity: '1.750', reason: 'Venta', note: ' Mostrador ' });
    assert.equal(res.status, 422);
    assert.equal(res.data.error, 'No hay cambios para guardar. Cambiar la cantidad, el motivo o la nota.');
    assert.equal((await operations(productId)).length, 2);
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
    const onVoid = await correct(first.data.voidId, { quantity: '6', reason: 'Compra' });
    assert.deepEqual([onVoid.status, onVoid.data.error], [400, 'Una anulación no se puede corregir.']);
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

describe('identificadores, producto desactivado y concurrencia', () => {
  test('la anulación necesita su propio id, distinto del de la corregida y de cualquier otra operación', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '4' });
    const id = newId();
    const same = await correct(original, { id, voidId: id, quantity: '3', reason: 'Compra' });
    assert.equal(same.status, 400);
    assert.match(same.data.error, /Falta el identificador/);
    const other = await entry({ productId, quantity: '1' });
    const taken = await correct(original, { voidId: other, quantity: '3', reason: 'Compra' });
    assert.equal(taken.status, 409);
    assert.equal(taken.data.code, 'conflict');
    assert.equal(await stock(productId), 5000);
    assert.equal((await operations(productId)).length, 2);
  });

  test('un producto desactivado no se corrige y la lista lo indica', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '2' });
    await db.pool.query('UPDATE products SET active = false WHERE id = $1', [productId]);
    try {
      const res = await correct(original, { quantity: '3', reason: 'Compra' });
      assert.equal(res.status, 409);
      assert.equal(res.data.code, 'product_inactive');
      assert.equal(res.data.fields, undefined, 'no es un error de un campo del formulario');
      assert.equal(res.data.error, 'El producto está desactivado. Activarlo en Inventario antes de corregir sus movimientos.');
      assert.equal((await operations(productId))[0].productActive, false);
      assert.equal(await stock(productId), 2000);
    } finally {
      await db.pool.query('UPDATE products SET active = true WHERE id = $1', [productId]);
    }
    assert.equal((await operations(productId))[0].productActive, true);
  });

  test('dos correcciones simultáneas de la misma operación: una se guarda y la otra se rechaza', async () => {
    const productId = await createProduct();
    await entry({ productId, quantity: '10' });
    const original = await output({ productId, quantity: '2' });
    const results = await Promise.all(['3', '4'].map((quantity) => correct(original, { quantity, reason: 'Venta' })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const saved = results.find((r) => r.status === 201);
    const quantity = (await operations(productId)).find((o) => o.id === saved.data.id).quantity;
    assert.equal(await stock(productId), 10000 + quantity);
    assert.equal((await operations(productId)).length, 4);
  });

  test('una corrección y una anulación simultáneas: solo una se aplica', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '6' });
    const [fix, voiding] = await Promise.all([
      correct(original, { quantity: '7.5', reason: 'Compra' }),
      cashier.post(`/api/operations/${original}/void`, { id: newId(), reason: 'Error' }),
    ]);
    assert.deepEqual([fix.status, voiding.status].sort(), [201, 409]);
    assert.equal(await stock(productId), fix.status === 201 ? 7500 : 0);
  });

  test('la fila de la anulación indica que viene de una corrección y cuántos lotes tenía la original', async () => {
    const productId = await createProduct();
    const original = await entry({ productId, quantity: '2' });
    const plain = await entry({ productId, quantity: '1' });
    const voidPlain = await cashier.post(`/api/operations/${plain}/void`, { id: newId(), reason: 'Error' });
    const res = await correct(original, { quantity: '2.5', reason: 'Compra' });
    const ops = await operations(productId);
    assert.equal(ops.find((o) => o.id === res.data.voidId).voidsForCorrection, true);
    assert.equal(ops.find((o) => o.id === voidPlain.data.id).voidsForCorrection, false);
    assert.equal(ops.find((o) => o.id === res.data.id).lotCount, 1);
  });
});

describe('correcciones en reportes, lotes terminados y CSV', () => {
  test('Reportes cuenta la corregida con decimales y no cuenta su anulación en Anulaciones', async () => {
    const today = todayLocal(zone);
    const category = await superadmin.post('/api/categories', { name: `Corregidos ${newId().slice(0, 6)}` });
    assert.equal(category.status, 201, JSON.stringify(category.data));
    const categoryId = category.data.id ?? (await db.pool.query('SELECT id FROM categories ORDER BY created_at DESC LIMIT 1')).rows[0].id;
    const productId = await createProduct(cashier, data.b1, { categoryId, salePrice: '12.35', cost: '3.33' });
    const entryId = await entry({ productId, quantity: '10.5', unitCost: '3.33' });
    const sale = await output({ productId, quantity: '2.125' });
    const mistaken = await output({ productId, quantity: '1', reason: 'Uso en consulta' });
    assert.equal((await correct(entryId, { quantity: '10.25', unitCost: '3.37', reason: 'Compra' })).status, 201);
    assert.equal((await correct(sale, { quantity: '2.375', reason: 'Venta' })).status, 201);
    assert.equal((await cashier.post(`/api/operations/${mistaken}/void`, { id: newId(), reason: 'No se usó' })).status, 201);

    const { data: report } = await superadmin.get(
      `/api/reports/movements?from=${today}&to=${today}&branchId=${data.b1}&categoryId=${categoryId}`,
    );
    const b1 = report.byBranch[data.b1];
    // 10.25 x 3.37 = 34.5425 y 2.375 x 12.35 = 29.33125: cada uno se redondea a centavos.
    assert.deepEqual(
      [b1.entries, b1.entryCostCents, b1.outputs.Venta, b1.outputs['Uso en consulta'], b1.saleCents, b1.voids],
      [1, 3454, 1, 0, 2933, 1],
    );

    const products = await superadmin.get(`/api/reports/products?from=${today}&to=${today}&branchId=${data.b1}&categoryId=${categoryId}`);
    assert.equal(products.status, 200, JSON.stringify(products.data));
    const row = products.data.items.find((p) => p.id === productId);
    assert.deepEqual([row.stock, row.outputs, row.sold, row.soldCents], [7875, 2375, 2375, 2933]);
  });

  test('corregir la salida que terminó un lote no cambia la fecha en que terminó', async () => {
    const productId = await createProduct(cashier, data.b1, { tracksExpiry: true });
    await entry({ productId, quantity: '2', lotCode: 'FIN', expiresOn: '2099-03-01', operationDate: daysAgo(5) });
    const original = await output({ productId, quantity: '2', operationDate: daysAgo(4) });
    const finished = async () => (await cashier.get(`/api/products/${productId}/finished-batches?branchId=${data.b1}`)).data.items;
    const before = await finished();
    assert.equal(formatDate(before[0].finishedAt, zone), daysAgo(4));
    assert.equal((await correct(original, { quantity: '2', reason: 'Venta', note: 'Venta de mostrador' })).status, 201);
    const after = await finished();
    assert.deepEqual(
      after.map((b) => [b.lotCode, b.entered, formatDate(b.finishedAt, zone)]),
      [['FIN', 2000, daysAgo(4)]],
    );
  });

  test('el CSV de movimientos dice a cuál corrige cada corregida', async () => {
    const productId = await createProduct(cashier, data.b1, { name: `CSV corregido ${newId().slice(0, 6)}` });
    const original = await entry({ productId, quantity: '3' });
    const res = await correct(original, { quantity: '3.5', reason: 'Compra' });
    const csv = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}&productId=${productId}`);
    const lines = csv.data.trim().split('\r\n');
    const header = lines[0].split(',');
    assert.deepEqual(header.slice(-4), ['Operación', 'Anula a', 'Corrige a', 'Subida al servidor']);
    const column = (name) => header.indexOf(name);
    const rows = lines.slice(1).map((line) => line.split(','));
    const rowOf = (id) => rows.find((r) => r[column('Operación')] === id);
    assert.equal(rowOf(res.data.id)[column('Corrige a')], original);
    assert.equal(rowOf(res.data.id)[column('Anula a')], '');
    assert.equal(rowOf(res.data.voidId)[column('Anula a')], original);
    assert.equal(rowOf(original)[column('Corrige a')], '');
  });
});
