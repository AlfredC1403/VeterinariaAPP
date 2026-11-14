import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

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

async function createProduct(c, branchId, overrides = {}) {
  const res = await c.post('/api/products', {
    branchId,
    name: `Producto ${newId().slice(0, 8)}`,
    categoryId: data.categoryId,
    unit: 'libra',
    allowsFraction: true,
    tracksExpiry: true,
    salePrice: '45.50',
    cost: '30',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

const entry = (c, body) => c.post('/api/operations/entry', { id: newId(), reason: 'Compra', ...body });
const output = (c, body) => c.post('/api/operations/output', { id: newId(), reason: 'Venta', ...body });
const product = async (c, id, branchId) => (await c.get(`/api/products/${id}?branchId=${branchId}`)).data;

describe('entradas y salidas', () => {
  test('la salida descuenta primero el lote que vence antes y reparte entre lotes', async () => {
    const id = await createProduct(cashier, data.b1);
    assert.equal((await entry(cashier, { productId: id, quantity: '20', lotCode: 'L2', expiresOn: '2027-06-01' })).status, 201);
    assert.equal((await entry(cashier, { productId: id, quantity: '10.5', lotCode: 'L1', expiresOn: '2026-12-01' })).status, 201);
    const out = await output(cashier, { productId: id, quantity: '12.25' });
    assert.equal(out.status, 201);
    const p = await product(cashier, id, data.b1);
    assert.equal(p.stock, 18250);
    assert.deepEqual(
      p.batches.map((b) => [b.lotCode, b.stock]),
      [['L2', 18250]],
    );
  });

  test('no permite sacar más de lo que hay y dice cuánto hay', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '2.5', expiresOn: '2027-01-01' });
    const res = await output(cashier, { productId: id, quantity: '2.501' });
    assert.equal(res.status, 422);
    assert.equal(res.data.fields.quantity, 'No hay suficiente existencia. Disponible: 2.5 libras.');
    assert.equal((await product(cashier, id, data.b1)).stock, 2500);
  });

  test('la misma entrada enviada dos veces se guarda una sola vez', async () => {
    const id = await createProduct(cashier, data.b1);
    const body = { id: newId(), reason: 'Compra', productId: id, quantity: '3', expiresOn: '2027-01-01' };
    assert.equal((await cashier.post('/api/operations/entry', body)).status, 201);
    const again = await cashier.post('/api/operations/entry', body);
    assert.equal(again.status, 200);
    assert.equal(again.data.duplicate, true);
    assert.equal((await product(cashier, id, data.b1)).stock, 3000);
  });

  test('las entradas al mismo lote y fecha se suman en un solo lote', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'abc', expiresOn: '2027-01-01' });
    await entry(cashier, { productId: id, quantity: '2', lotCode: 'ABC', expiresOn: '2027-01-01' });
    const p = await product(cashier, id, data.b1);
    assert.equal(p.batches.length, 1);
    assert.equal(p.batches[0].stock, 3000);
  });

  test('valida cantidad, fecha de vencimiento obligatoria, motivo y fracciones', async () => {
    const id = await createProduct(cashier, data.b1);
    let res = await entry(cashier, { productId: id, quantity: '0', reason: 'Inventado' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.quantity);
    assert.ok(res.data.fields.reason);
    assert.match(res.data.fields.expiresOn, /vence/);
    res = await entry(cashier, { productId: id, quantity: '1', expiresOn: '2026-02-30' });
    assert.ok(res.data.fields.expiresOn);
    const whole = await createProduct(cashier, data.b1, { allowsFraction: false, tracksExpiry: false, unit: 'unidad' });
    res = await entry(cashier, { productId: whole, quantity: '1.5' });
    assert.match(res.data.fields.quantity, /entera/);
    assert.equal((await entry(cashier, { productId: whole, quantity: '4' })).status, 201);
  });

  test('permite sacar producto vencido y lo avisa', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '1', expiresOn: '2020-01-01' });
    const res = await output(cashier, { productId: id, quantity: '1' });
    assert.equal(res.status, 201);
    assert.equal(res.data.usedExpired, true);
  });

  test('pide un identificador válido para la operación', async () => {
    const id = await createProduct(cashier, data.b1);
    const res = await cashier.post('/api/operations/entry', { id: 'x', productId: id, quantity: '1', reason: 'Compra' });
    assert.equal(res.status, 400);
  });
});

describe('producto nuevo con existencia', () => {
  const newProduct = (overrides = {}) =>
    cashier.post('/api/products', {
      id: newId(),
      branchId: data.b1,
      name: `Con existencia ${newId().slice(0, 8)}`,
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      tracksExpiry: true,
      salePrice: '45.50',
      cost: '30.25',
      ...overrides,
    });
  const productCount = async (name) => (await db.pool.query('SELECT count(*)::int AS n FROM products WHERE name = $1', [name])).rows[0].n;

  test('la cantidad se guarda como entrada de Inventario inicial con el precio de costo y la fecha', async () => {
    const res = await newProduct({ quantity: '12.375', expiresOn: '2027-03-15' });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    const p = await product(cashier, res.data.id, data.b1);
    assert.equal(p.stock, 12375);
    assert.deepEqual(
      p.batches.map((b) => [b.expiresOn, b.stock]),
      [['2027-03-15', 12375]],
    );
    const ops = await cashier.get(`/api/operations?productId=${res.data.id}`);
    assert.equal(ops.data.total, 1);
    assert.equal(ops.data.items[0].reason, 'Inventario inicial');
    const movement = await db.pool.query(
      'SELECT m.unit_cost_cents FROM movements m JOIN operations o ON o.id = m.operation_id WHERE o.product_id = $1',
      [res.data.id],
    );
    assert.equal(Number(movement.rows[0].unit_cost_cents), 3025);
  });

  test('sin cantidad el producto se crea sin existencia ni movimientos', async () => {
    const res = await newProduct({ quantity: '', tracksExpiry: false });
    assert.equal(res.status, 201);
    assert.equal((await product(cashier, res.data.id, data.b1)).stock, 0);
    assert.equal((await cashier.get(`/api/operations?productId=${res.data.id}`)).data.total, 0);
  });

  test('con un error en la cantidad o la fecha no se crea el producto', async () => {
    const cases = [
      [{ quantity: '0' }, 'quantity', 'La cantidad tiene que ser mayor que 0.'],
      [{ quantity: '-2', expiresOn: '2027-01-01' }, 'quantity', null],
      [{ quantity: '1.5', allowsFraction: false, expiresOn: '2027-01-01' }, 'quantity', null],
      [{ quantity: '3' }, 'expiresOn', 'Este producto vence: seleccionar la fecha de vencimiento.'],
      [{ quantity: '3', expiresOn: '2027-02-30' }, 'expiresOn', 'Seleccionar una fecha válida.'],
      [{ expiresOn: '2027-01-01' }, 'expiresOn', null],
    ];
    for (const [overrides, fieldName, message] of cases) {
      const name = `Fallido ${newId().slice(0, 8)}`;
      const res = await newProduct({ name, ...overrides });
      assert.equal(res.status, 422, JSON.stringify(overrides));
      assert.ok(res.data.fields[fieldName], JSON.stringify(res.data));
      if (message) assert.equal(res.data.fields[fieldName], message);
      assert.equal(await productCount(name), 0, JSON.stringify(overrides));
    }
  });

  test('el reintento con el mismo id no duplica la existencia', async () => {
    const body = { id: newId(), name: `Reintento ${newId().slice(0, 8)}`, quantity: '5', expiresOn: '2027-01-01' };
    assert.equal((await newProduct(body)).status, 201);
    const again = await newProduct(body);
    assert.equal(again.status, 200);
    assert.equal((await product(cashier, body.id, data.b1)).stock, 5000);
  });
});

describe('anulaciones', () => {
  test('anular una salida devuelve la existencia a sus lotes y queda registrada', async () => {
    const id = await createProduct(superadmin, data.b1);
    await entry(superadmin, { branchId: data.b1, productId: id, quantity: '5', expiresOn: '2027-01-01' });
    const out = await output(superadmin, { branchId: data.b1, productId: id, quantity: '2' });
    const res = await superadmin.post(`/api/operations/${out.data.id}/void`, { id: newId(), reason: 'Error de digitación' });
    assert.equal(res.status, 201);
    assert.equal((await product(superadmin, id, data.b1)).stock, 5000);
    const ops = await superadmin.get(`/api/operations?branchId=${data.b1}&productId=${id}`);
    const voided = ops.data.items.find((o) => o.id === out.data.id);
    assert.equal(voided.voided.reason, 'Error de digitación');
    assert.equal(ops.data.items[0].kind, 'void');
    const again = await superadmin.post(`/api/operations/${out.data.id}/void`, { id: newId(), reason: 'otra vez' });
    assert.equal(again.status, 409);
  });

  test('no se puede anular una entrada si ya salió parte del lote', async () => {
    const id = await createProduct(superadmin, data.b1);
    const e = await entry(superadmin, { branchId: data.b1, productId: id, quantity: '5', expiresOn: '2027-01-01' });
    await output(superadmin, { branchId: data.b1, productId: id, quantity: '1' });
    const res = await superadmin.post(`/api/operations/${e.data.id}/void`, { id: newId(), reason: 'x' });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, 'stock_used');
  });

  test('el cajero anula solo en su sucursal y el motivo es obligatorio', async () => {
    const id = await createProduct(superadmin, data.b1);
    const otherId = await createProduct(superadmin, data.b2);
    const other = await entry(superadmin, { branchId: data.b2, productId: otherId, quantity: '1', expiresOn: '2027-01-01' });
    assert.equal((await cashier.post(`/api/operations/${other.data.id}/void`, { id: newId(), reason: 'x' })).status, 404);
    const e = await entry(superadmin, { branchId: data.b1, productId: id, quantity: '1', expiresOn: '2027-01-01' });
    assert.equal((await cashier.post(`/api/operations/${e.data.id}/void`, { id: newId(), reason: 'Mal contado' })).status, 201);
    assert.equal((await product(cashier, id, data.b1)).stock, 0);
    const res = await superadmin.post(`/api/operations/${other.data.id}/void`, { id: newId(), reason: '  ' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.reason);
  });

  test('los movimientos no se pueden editar ni borrar en la base de datos', async () => {
    await assert.rejects(db.pool.query('DELETE FROM movements'), /no admite cambios/);
    await assert.rejects(db.pool.query(`UPDATE operations SET reason = 'x'`), /no admite cambios/);
    await assert.rejects(db.pool.query('DELETE FROM audit_log'), /no admite cambios/);
  });
});

describe('corregir lote y vencimiento', () => {
  const editBatch = (c, batchId, body) => c.put(`/api/batches/${batchId}`, { reason: 'Fecha mal escrita', ...body });
  const auditRows = async (batchId) =>
    (await db.pool.query(`SELECT before_value, after_value FROM audit_log WHERE action = 'batch_updated' AND entity_id = $1`, [batchId]))
      .rows;

  test('corrige la fecha de un lote del que ya salió parte, sin cambiar la existencia, y queda en la auditoría', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '10', lotCode: 'A1', expiresOn: '2026-01-15' });
    await output(cashier, { productId: id, quantity: '2.5' });
    const [batch] = (await product(cashier, id, data.b1)).batches;
    const res = await editBatch(cashier, batch.id, { branchId: data.b1, lotCode: 'A1', expiresOn: '2027-01-15' });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.changed, true);
    const p = await product(cashier, id, data.b1);
    assert.deepEqual(
      p.batches.map((b) => [b.lotCode, b.expiresOn, b.stock]),
      [['A1', '2027-01-15', 7500]],
    );
    assert.equal(p.stock, 7500);
    assert.equal(p.nextExpiry, '2027-01-15');
    const rows = await auditRows(batch.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].before_value.expiresOn, '2026-01-15');
    assert.equal(rows[0].after_value.expiresOn, '2027-01-15');
    assert.equal(rows[0].after_value.reason, 'Fecha mal escrita');
  });

  test('corrige el número de lote y las salidas usan la fecha corregida', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '5', lotCode: 'X', expiresOn: '2027-03-01' });
    await entry(cashier, { productId: id, quantity: '5', lotCode: 'Y', expiresOn: '2028-03-01' });
    const late = (await product(cashier, id, data.b1)).batches.find((b) => b.lotCode === 'Y');
    assert.equal((await editBatch(cashier, late.id, { lotCode: 'Y-2', expiresOn: '2026-12-01' })).status, 200);
    await output(cashier, { productId: id, quantity: '5' });
    const p = await product(cashier, id, data.b1);
    assert.deepEqual(
      p.batches.map((b) => b.lotCode),
      ['X'],
    );
  });

  test('valida la fecha, el largo del lote y la fecha obligatoria del producto que vence', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '1', expiresOn: '2027-01-01' });
    const [batch] = (await product(cashier, id, data.b1)).batches;
    let res = await editBatch(cashier, batch.id, { expiresOn: null });
    assert.equal(res.status, 422);
    assert.match(res.data.fields.expiresOn, /vence/);
    res = await editBatch(cashier, batch.id, { expiresOn: '2027-02-30' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.expiresOn);
    res = await editBatch(cashier, batch.id, { lotCode: 'L'.repeat(41), expiresOn: '2027-01-01' });
    assert.equal(res.status, 422);
    assert.ok(res.data.fields.lotCode);
    res = await editBatch(cashier, batch.id, { lotCode: 'L2', expiresOn: '2027-01-01', reason: '  ' });
    assert.equal(res.status, 422);
    assert.match(res.data.fields.reason, /motivo/);
    assert.equal((await product(cashier, id, data.b1)).batches[0].expiresOn, '2027-01-01');
  });

  test('un producto sin vencimiento puede quedar sin lote ni fecha, y la auditoría lo dice', async () => {
    const id = await createProduct(cashier, data.b1, { tracksExpiry: false });
    await entry(cashier, { productId: id, quantity: '3', lotCode: 'C-1', expiresOn: '2027-01-01' });
    const [batch] = (await product(cashier, id, data.b1)).batches;
    assert.equal((await editBatch(cashier, batch.id, { lotCode: '', expiresOn: '' })).status, 200);
    const [after] = (await product(cashier, id, data.b1)).batches;
    assert.equal(after.lotCode, null);
    assert.equal(after.expiresOn, null);
    const [row] = await auditRows(batch.id);
    assert.equal(row.after_value.lotCode, 'Sin lote');
    assert.equal(row.after_value.expiresOn, 'Sin fecha');
  });

  test('una entrada posterior con los datos corregidos se suma al mismo lote', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '2', lotCode: 'M1', expiresOn: '2026-02-01' });
    const [batch] = (await product(cashier, id, data.b1)).batches;
    await editBatch(cashier, batch.id, { lotCode: 'M1', expiresOn: '2027-02-01' });
    await entry(cashier, { productId: id, quantity: '3', lotCode: 'm1', expiresOn: '2027-02-01' });
    const p = await product(cashier, id, data.b1);
    assert.deepEqual(
      p.batches.map((b) => [b.id, b.stock]),
      [[batch.id, 5000]],
    );
  });

  test('tampoco deja repetir un lote que ya se terminó', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'Z1', expiresOn: '2027-05-01' });
    await output(cashier, { productId: id, quantity: '1' });
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'Z2', expiresOn: '2027-05-01' });
    const [current] = (await product(cashier, id, data.b1)).batches;
    const res = await editBatch(cashier, current.id, { lotCode: 'Z1', expiresOn: '2027-05-01' });
    assert.equal(res.status, 422);
    assert.match(res.data.fields.batch, /ya no tenga existencia/);
  });

  test('no deja dos lotes iguales y sin cambios no audita', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'L1', expiresOn: '2027-01-01' });
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'L2', expiresOn: '2027-01-01' });
    const [first, second] = (await product(cashier, id, data.b1)).batches;
    const clash = await editBatch(cashier, second.id, { lotCode: first.lotCode.toLowerCase(), expiresOn: first.expiresOn });
    assert.equal(clash.status, 422);
    assert.match(clash.data.fields.batch, /otro lote/);
    const same = await editBatch(cashier, first.id, { lotCode: first.lotCode, expiresOn: first.expiresOn });
    assert.equal(same.status, 200);
    assert.equal(same.data.changed, false);
    assert.equal((await auditRows(first.id)).length, 0);
  });

  test('el cajero no corrige lotes de otra sucursal; el superadmin sí', async () => {
    const id = await createProduct(superadmin, data.b2, { branchId: data.b2 });
    await entry(superadmin, { productId: id, branchId: data.b2, quantity: '1', expiresOn: '2027-01-01' });
    const [batch] = (await product(superadmin, id, data.b2)).batches;
    assert.equal((await editBatch(cashier, batch.id, { expiresOn: '2028-01-01' })).status, 404);
    assert.equal((await editBatch(cashier, batch.id, { branchId: data.b2, expiresOn: '2028-01-01' })).status, 409);
    assert.equal((await editBatch(cashier, 'no-es-uuid', { expiresOn: '2028-01-01' })).status, 404);
    assert.equal((await editBatch(superadmin, batch.id, { branchId: data.b2, expiresOn: '2028-01-01' })).status, 200);
    assert.equal((await product(superadmin, id, data.b2)).batches[0].expiresOn, '2028-01-01');
  });
});

describe('lotes terminados', () => {
  const finished = async (c, id, branchId, query = '') => c.get(`/api/products/${id}/finished-batches?branchId=${branchId}${query}`);

  test('lista solo los lotes que se acabaron, con lo que entró, del más reciente al más antiguo', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '2.5', lotCode: 'T1', expiresOn: '2027-01-01' });
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'T2', expiresOn: '2027-02-01' });
    await entry(cashier, { productId: id, quantity: '4', lotCode: 'T3', expiresOn: '2027-03-01' });
    await output(cashier, { productId: id, quantity: '2.5' });
    await output(cashier, { productId: id, quantity: '1' });
    const res = await finished(cashier, id, data.b1);
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual(
      res.data.items.map((b) => [b.lotCode, b.expiresOn, b.entered]),
      [
        ['T2', '2027-02-01', 1000],
        ['T1', '2027-01-01', 2500],
      ],
    );
    assert.equal(res.data.total, 2);
    assert.ok(res.data.items[0].finishedAt);
    const p = await product(cashier, id, data.b1);
    assert.deepEqual(
      p.batches.map((b) => b.lotCode),
      ['T3'],
    );
  });

  test('pagina y no cuenta un lote cuya única entrada se anuló', async () => {
    const id = await createProduct(cashier, data.b1);
    for (const lot of ['P1', 'P2', 'P3']) {
      await entry(cashier, { productId: id, quantity: '1', lotCode: lot, expiresOn: '2027-01-01' });
    }
    await output(cashier, { productId: id, quantity: '3' });
    const mistaken = await entry(cashier, { productId: id, quantity: '5', lotCode: 'ERR', expiresOn: '2027-01-01' });
    await cashier.post(`/api/operations/${mistaken.data.id}/void`, { id: newId(), reason: 'Error' });
    const first = await finished(cashier, id, data.b1, '&pageSize=10&page=1');
    assert.equal(first.data.total, 3);
    assert.ok(!first.data.items.some((b) => b.lotCode === 'ERR'));
    const beyond = await finished(cashier, id, data.b1, '&pageSize=10&page=2');
    assert.equal(beyond.data.total, 3);
    assert.equal(beyond.data.items.length, 0);
  });

  test('un lote vuelve a la existencia si se anula la salida que lo terminó', async () => {
    const id = await createProduct(cashier, data.b1);
    await entry(cashier, { productId: id, quantity: '2', lotCode: 'R1', expiresOn: '2027-01-01' });
    const out = await output(cashier, { productId: id, quantity: '2' });
    assert.equal((await finished(cashier, id, data.b1)).data.total, 1);
    await cashier.post(`/api/operations/${out.data.id}/void`, { id: newId(), reason: 'Se registró de más' });
    assert.equal((await finished(cashier, id, data.b1)).data.total, 0);
    assert.deepEqual(
      (await product(cashier, id, data.b1)).batches.map((b) => [b.lotCode, b.stock]),
      [['R1', 2000]],
    );
  });

  test('la fecha de término es la de la salida aunque una entrada sin conexión tenga hora posterior', async () => {
    const id = await createProduct(cashier, data.b1);
    const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'H1', expiresOn: '2027-01-01', occurredAt: at(180) });
    await entry(cashier, { productId: id, quantity: '1', lotCode: 'H1', expiresOn: '2027-01-01', occurredAt: at(10) });
    const outAt = at(60);
    assert.equal((await output(cashier, { productId: id, quantity: '2', occurredAt: outAt })).status, 201);
    const res = await finished(cashier, id, data.b1);
    assert.deepEqual(
      res.data.items.map((b) => [b.lotCode, b.entered, b.finishedAt]),
      [['H1', 2000, outAt]],
    );
  });

  test('el cajero no ve los lotes de un producto de otra sucursal', async () => {
    const id = await createProduct(superadmin, data.b2, { branchId: data.b2 });
    assert.equal((await finished(cashier, id, data.b2)).status, 404);
    assert.equal((await finished(superadmin, id, data.b2)).status, 200);
    assert.equal((await cashier.get(`/api/products/no-es-uuid/finished-batches`)).status, 404);
  });
});

describe('sucursales y permisos', () => {
  test('el cajero solo ve su sucursal aunque pida otra, y no puede mover otra', async () => {
    const id = await createProduct(superadmin, data.b2);
    await entry(superadmin, { branchId: data.b2, productId: id, quantity: '7', expiresOn: '2027-01-01' });
    // El producto es de la sucursal B: para el cajero de A no existe.
    assert.equal((await cashier.get(`/api/products/${id}?branchId=${data.b2}`)).status, 404);
    const res = await entry(cashier, { branchId: data.b2, productId: id, quantity: '1', expiresOn: '2027-01-01' });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, 'branch_changed');
    const edit = {
      branchId: data.b2,
      name: `Otra ${id.slice(0, 8)}`,
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      salePrice: '1',
    };
    assert.equal((await cashier.put(`/api/products/${id}`, edit)).status, 409);
    assert.equal((await cashier.put(`/api/products/${id}`, { ...edit, branchId: data.b1 })).status, 404);
    const own = await entry(cashier, { branchId: data.b1, productId: id, quantity: '1', expiresOn: '2027-01-01' });
    assert.equal(own.status, 422);
    assert.ok(own.data.fields.productId);
    assert.equal((await product(superadmin, id, data.b2)).stock, 7000);
  });

  test('cada sucursal tiene su propio catálogo: lo que crea o cambia una no aparece en la otra', async () => {
    const name = `Propio ${newId().slice(0, 8)}`;
    const inA = await createProduct(cashier, data.b1, { name, code: name.toUpperCase().replace(' ', '-') });
    // El mismo nombre y código se pueden usar en otra sucursal.
    const inB = await createProduct(superadmin, data.b2, { name, code: name.toUpperCase().replace(' ', '-') });
    assert.notEqual(inA, inB);
    const q = `q=${encodeURIComponent(name)}`;
    assert.deepEqual(
      (await superadmin.get(`/api/inventory?branchId=${data.b1}&${q}`)).data.items.map((p) => p.id),
      [inA],
    );
    assert.deepEqual(
      (await superadmin.get(`/api/inventory?branchId=${data.b2}&${q}`)).data.items.map((p) => p.id),
      [inB],
    );
    const catalogB = (await superadmin.get(`/api/inventory/catalog?branchId=${data.b2}`)).data.items.map((p) => p.id);
    assert.ok(catalogB.includes(inB) && !catalogB.includes(inA));
    const edit = { branchId: data.b1, name: `${name} cambiado`, categoryId: data.categoryId, unit: 'libra', salePrice: '1', active: false };
    assert.equal((await cashier.put(`/api/products/${inA}`, edit)).status, 200);
    const b = await product(superadmin, inB, data.b2);
    assert.equal(b.name, name);
    assert.equal(b.active, true);
    // En la base de datos tampoco puede quedar un lote de una sucursal en un producto de otra.
    await assert.rejects(
      db.pool.query(`INSERT INTO batches (product_id, branch_id) VALUES ($1, $2)`, [inB, data.b1]),
      /batches_product_branch_fkey/,
    );
  });

  test('un producto solo se edita desde su sucursal', async () => {
    const id = await createProduct(superadmin, data.b1, { salePrice: '100' });
    const base = {
      name: `Precios ${id.slice(0, 8)}`,
      categoryId: data.categoryId,
      unit: 'libra',
      allowsFraction: true,
      tracksExpiry: true,
    };
    assert.equal((await superadmin.put(`/api/products/${id}`, { ...base, branchId: data.b2, salePrice: '120.75' })).status, 404);
    assert.equal((await cashier.put(`/api/products/${id}`, { ...base, salePrice: '99.99' })).status, 200);
    assert.equal((await product(superadmin, id, data.b1)).salePriceCents, 9999);
  });

  test('el cajero crea y edita productos de su sucursal pero no administra', async () => {
    const id = await createProduct(cashier, data.b1);
    const body = { name: `Cambio ${id.slice(0, 8)}`, categoryId: data.categoryId, unit: 'libra', allowsFraction: true, salePrice: '50' };
    assert.equal((await cashier.put(`/api/products/${id}`, body)).status, 200);
    assert.equal((await product(cashier, id, data.b1)).salePriceCents, 5000);
    // El precio que cambia es el de su sucursal; pedir otra sucursal se rechaza.
    assert.equal((await cashier.put(`/api/products/${id}`, { ...body, branchId: data.b2 })).status, 409);
    for (const path of ['/api/users', '/api/audit', '/api/branches']) assert.equal((await cashier.get(path)).status, 403, path);
    assert.equal((await cashier.put('/api/settings', {})).status, 403);
  });

  test('nombres y códigos de producto únicos', async () => {
    await createProduct(superadmin, data.b1, { name: 'Único', code: 'U-1' });
    let res = await superadmin.post('/api/products', { branchId: data.b1, name: 'único', categoryId: data.categoryId, unit: 'unidad' });
    assert.equal(res.data.fields.name, 'Ya existe un producto con ese nombre en esta sucursal.');
    res = await superadmin.post('/api/products', {
      branchId: data.b1,
      name: 'Otro',
      code: 'u-1',
      categoryId: data.categoryId,
      unit: 'unidad',
    });
    assert.equal(res.data.fields.code, 'Ya existe un producto con ese código en esta sucursal.');
  });

  test('el superadmin edita y desactiva un producto', async () => {
    const id = await createProduct(superadmin, data.b1, { name: 'Para editar' });
    const res = await superadmin.put(`/api/products/${id}`, {
      branchId: data.b1,
      name: 'Editado',
      categoryId: data.categoryId,
      unit: 'unidad',
      salePrice: '10',
      active: false,
    });
    assert.equal(res.status, 200);
    const p = await product(superadmin, id, data.b1);
    assert.equal(p.name, 'Editado');
    assert.equal(p.active, false);
    const list = await superadmin.get(`/api/inventory?branchId=${data.b1}&q=Editado`);
    assert.equal(list.data.total, 0);
    const move = await entry(superadmin, { branchId: data.b1, productId: id, quantity: '1' });
    assert.match(move.data.fields.productId, /desactivado/);
  });
});

describe('listas, alertas y exportación', () => {
  test('ordena por cada columna, con los vacíos al final y desempate por nombre', async () => {
    const tag = `Ord${newId().slice(0, 6)}`;
    const make = async (suffix, overrides) => createProduct(cashier, data.b1, { name: `${tag} ${suffix}`, ...overrides });
    const a = await make('A', { salePrice: '10', cost: '4' });
    const b = await make('B', { tracksExpiry: false, salePrice: null, cost: null });
    const c = await make('C', { salePrice: '50.25', cost: '30' });
    await entry(cashier, { productId: a, quantity: '5', expiresOn: '2027-06-01' });
    await entry(cashier, { productId: b, quantity: '1.5' });
    await entry(cashier, { productId: c, quantity: '20', expiresOn: '2026-12-01' });
    const order = async (sort, dir) =>
      (await cashier.get(`/api/inventory?branchId=${data.b1}&q=${tag}&sort=${sort}&dir=${dir}`)).data.items.map((p) => p.name.slice(-1));
    assert.deepEqual(await order('name', 'desc'), ['C', 'B', 'A']);
    assert.deepEqual(await order('stock', 'asc'), ['B', 'A', 'C']);
    assert.deepEqual(await order('stock', 'desc'), ['C', 'A', 'B']);
    assert.deepEqual(await order('expiry', 'asc'), ['C', 'A', 'B']);
    assert.deepEqual(await order('expiry', 'desc'), ['A', 'C', 'B']);
    assert.deepEqual(await order('price', 'desc'), ['C', 'A', 'B']);
    assert.deepEqual(await order('cost', 'asc'), ['A', 'C', 'B']);
    assert.deepEqual(await order('category', 'asc'), ['A', 'B', 'C']);
    assert.deepEqual(await order('p.name;DROP', 'x'), ['A', 'B', 'C']);
    assert.deepEqual(await order('__proto__', 'desc'), ['A', 'B', 'C']);
  });

  test('un empate en la columna ordenada se desempata por nombre', async () => {
    const tag = `Emp${newId().slice(0, 6)}`;
    for (const name of ['D', 'B', 'E', 'A', 'C']) {
      const id = await createProduct(cashier, data.b1, { name: `${tag} ${name}` });
      await entry(cashier, { productId: id, quantity: name === 'E' ? '1' : '2', expiresOn: '2027-01-01' });
    }
    const res = await cashier.get(`/api/inventory?branchId=${data.b1}&q=${tag}&sort=stock&dir=desc`);
    assert.deepEqual(
      res.data.items.map((p) => p.name.slice(-1)),
      ['A', 'B', 'C', 'D', 'E'],
    );
  });

  test('por nombre, las tildes van con su letra y la ñ después de la n', async () => {
    const tag = `Tld${newId().slice(0, 6)}`;
    for (const name of ['Zinc', 'Papá', 'ácido', 'Ñame', 'papa', 'Nube']) await createProduct(cashier, data.b1, { name: `${tag} ${name}` });
    const res = await cashier.get(`/api/inventory?branchId=${data.b1}&q=${tag}&sort=name&dir=asc`);
    assert.deepEqual(
      res.data.items.map((p) => p.name.slice(tag.length + 1)),
      ['ácido', 'Nube', 'Ñame', 'papa', 'Papá', 'Zinc'],
    );
  });

  test('lista paginada con filtros de estado y búsqueda', async () => {
    const id = await createProduct(superadmin, data.b2, { name: 'Filtro vencido' });
    await entry(superadmin, { branchId: data.b2, productId: id, quantity: '1', expiresOn: '2020-01-01' });
    const expired = await superadmin.get(`/api/inventory?branchId=${data.b2}&status=expired`);
    assert.ok(expired.data.items.some((p) => p.id === id && p.expiryStatus === 'expired'));
    const search = await superadmin.get(`/api/inventory?branchId=${data.b2}&q=filtro%20venc&pageSize=10`);
    assert.equal(search.data.total, 1);
    assert.equal(search.data.pageSize, 10);
    const alerts = await superadmin.get(`/api/inventory/alerts?branchId=${data.b2}`);
    assert.ok(alerts.data.expired >= 1);
    const low = await superadmin.get(`/api/inventory?branchId=${data.b2}&status=low`);
    assert.ok(low.data.items.every((p) => p.lowStock));
  });

  test('el superadmin tiene que indicar una sucursal válida', async () => {
    assert.equal((await superadmin.get('/api/inventory')).status, 400);
    assert.equal((await superadmin.get('/api/inventory?branchId=00000000-0000-4000-8000-000000000000')).status, 404);
  });

  test('exporta inventario y movimientos a CSV para Excel', async () => {
    const id = await createProduct(superadmin, data.b1, { name: 'Para CSV, con coma' });
    await entry(superadmin, {
      branchId: data.b1,
      productId: id,
      quantity: '1.25',
      lotCode: 'X1',
      expiresOn: '2027-03-01',
      unitCost: '12.5',
    });
    const inv = await superadmin.get(`/api/export/inventory.csv?branchId=${data.b1}`);
    assert.equal(inv.status, 200);
    assert.match(inv.headers.get('content-disposition'), /inventario-\d{4}-\d{2}-\d{2}\.csv/);
    assert.match(inv.data, /"Para CSV, con coma",Medicinas,libra,X1,2027-03-01,1.25,45.50,30.00/);
    const ops = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}`);
    assert.match(ops.data, /Entrada,Compra,,"Para CSV, con coma",libra,X1,2027-03-01,1.25,12.50,Superadmin/);
  });

  test('filtra movimientos por tipo y fecha local', async () => {
    const all = await superadmin.get(`/api/operations?branchId=${data.b1}&kind=void&pageSize=50`);
    assert.ok(all.data.items.every((o) => o.kind === 'void'));
    const none = await superadmin.get(`/api/operations?branchId=${data.b1}&from=2000-01-01&to=2000-01-02`);
    assert.equal(none.data.total, 0);
  });
});

describe('operaciones simultáneas', () => {
  test('salidas en paralelo no sacan más de lo que hay', async () => {
    const id = await createProduct(cashier, data.b1, { tracksExpiry: false });
    await entry(cashier, { productId: id, quantity: '5' });
    const results = await Promise.all(Array.from({ length: 8 }, () => output(cashier, { productId: id, quantity: '1' })));
    assert.equal(results.filter((r) => r.status === 201).length, 5);
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 422));
    assert.equal((await product(cashier, id, data.b1)).stock, 0);
  });

  test('dos anulaciones simultáneas de la misma operación: una se guarda y la otra dice que ya estaba anulada', async () => {
    const id = await createProduct(superadmin, data.b1, { tracksExpiry: false });
    await entry(superadmin, { branchId: data.b1, productId: id, quantity: '4' });
    const out = await output(superadmin, { branchId: data.b1, productId: id, quantity: '3' });
    const results = await Promise.all(
      [1, 2, 3].map(() => superadmin.post(`/api/operations/${out.data.id}/void`, { id: newId(), reason: 'Doble clic' })),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.data.code === 'already_voided'));
    assert.equal((await product(superadmin, id, data.b1)).stock, 4000);
  });

  test('la misma operación enviada varias veces a la vez se guarda una sola vez y todas responden bien', async () => {
    const id = await createProduct(cashier, data.b1, { tracksExpiry: false });
    const body = { id: newId(), reason: 'Compra', productId: id, quantity: '2' };
    const results = await Promise.all([1, 2, 3, 4].map(() => cashier.post('/api/operations/entry', body)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 201]);
    assert.equal((await product(cashier, id, data.b1)).stock, 2000);
    const outBody = { id: newId(), reason: 'Venta', productId: id, quantity: '1' };
    const outs = await Promise.all([1, 2, 3].map(() => cashier.post('/api/operations/output', outBody)));
    assert.deepEqual(outs.map((r) => r.status).sort(), [200, 200, 201]);
    assert.equal((await product(cashier, id, data.b1)).stock, 1000);
  });

  test('crear el mismo producto otra vez con su id responde como ya creado', async () => {
    const body = { id: newId(), branchId: data.b1, name: 'Reintento de producto', categoryId: data.categoryId, unit: 'unidad' };
    const results = await Promise.all([1, 2].map(() => cashier.post('/api/products', body)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
    assert.ok(results.every((r) => r.data.id === body.id));
    assert.equal((await superadmin.post('/api/products', body)).status, 409);
    assert.equal((await cashier.post('/api/products', { ...body, id: 'x' })).status, 400);
  });
});

describe('correcciones de la validación', () => {
  test('la cantidad con coma de miles se guarda como mil, no como uno', async () => {
    const id = await createProduct(cashier, data.b1, { tracksExpiry: false, allowsFraction: false, unit: 'unidad' });
    assert.equal((await entry(cashier, { productId: id, quantity: '1,000' })).status, 201);
    assert.equal((await product(cashier, id, data.b1)).stock, 1_000_000);
  });

  test('una página después de la última dice el total real para volver a la última', async () => {
    const res = await superadmin.get(`/api/inventory?branchId=${data.b1}&page=999`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.items, []);
    assert.ok(res.data.total > 0);
    assert.equal(res.data.pages, Math.ceil(res.data.total / 25));
    const ops = await superadmin.get(`/api/operations?branchId=${data.b1}&page=999`);
    assert.ok(ops.data.total > 0);
    const audit = await superadmin.get('/api/audit?page=99999');
    assert.ok(audit.data.total > 0);
    const empty = await superadmin.get(`/api/inventory?branchId=${data.b1}&q=no-existe-nada&page=3`);
    assert.equal(empty.data.total, 0);
  });

  test('% y _ en la búsqueda se buscan tal cual', async () => {
    await createProduct(superadmin, data.b1, { name: 'Descuento 100% gasa' });
    await createProduct(superadmin, data.b1, { name: 'Gasa 1000 piezas' });
    const res = await superadmin.get(`/api/inventory?branchId=${data.b1}&q=${encodeURIComponent('100%')}`);
    assert.deepEqual(
      res.data.items.map((p) => p.name),
      ['Descuento 100% gasa'],
    );
    const users = await superadmin.get(`/api/users?q=${encodeURIComponent('_')}`);
    assert.equal(users.data.total, 0);
  });

  test('quien edita productos puede listar los desactivados, también el administrador', async () => {
    const id = await createProduct(superadmin, data.b1, { name: 'Desactivado para listar' });
    await superadmin.put(`/api/products/${id}`, {
      branchId: data.b1,
      name: 'Desactivado para listar',
      categoryId: data.categoryId,
      unit: 'libra',
      salePrice: '45.50',
      allowsFraction: true,
      active: false,
    });
    const q = `q=${encodeURIComponent('Desactivado para listar')}`;
    assert.equal((await superadmin.get(`/api/inventory?branchId=${data.b1}&${q}`)).data.total, 0);
    const withInactive = await superadmin.get(`/api/inventory?branchId=${data.b1}&${q}&includeInactive=true`);
    assert.equal(withInactive.data.items[0].active, false);
    assert.equal((await cashier.get(`/api/inventory?${q}&includeInactive=true`)).data.total, 1);
    const owner = client(server.baseUrl);
    await owner.login('dueno', 'dueno12345');
    assert.equal((await owner.get(`/api/inventory?branchId=${data.b1}&${q}&includeInactive=true`)).data.total, 1);
  });

  test('filtros Vence pronto y Por vencer separan los días del aviso rojo y del amarillo', async () => {
    const soon = await createProduct(superadmin, data.b2, { name: 'Vence en 10 días' });
    const later = await createProduct(superadmin, data.b2, { name: 'Vence en 60 días' });
    const today = (await superadmin.get('/api/auth/me')).data.today;
    const plus = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    await entry(superadmin, { branchId: data.b2, productId: soon, quantity: '1', expiresOn: plus(10) });
    await entry(superadmin, { branchId: data.b2, productId: later, quantity: '1', expiresOn: plus(60) });
    const red = await superadmin.get(`/api/inventory?branchId=${data.b2}&status=red&pageSize=50`);
    const yellow = await superadmin.get(`/api/inventory?branchId=${data.b2}&status=yellow&pageSize=50`);
    assert.ok(red.data.items.some((p) => p.id === soon));
    assert.ok(!red.data.items.some((p) => p.id === later));
    assert.ok(yellow.data.items.some((p) => p.id === later));
    assert.ok(!yellow.data.items.some((p) => p.id === soon));
    const alerts = await superadmin.get(`/api/inventory/alerts?branchId=${data.b2}`);
    assert.equal(alerts.data.red, red.data.total);
    assert.equal(alerts.data.yellow, yellow.data.total);
  });

  test('no deja quitar la venta por fracción mientras haya existencia con decimales', async () => {
    const id = await createProduct(superadmin, data.b2, { name: 'Fracción a entero', tracksExpiry: false });
    await entry(superadmin, { branchId: data.b2, productId: id, quantity: '2.5' });
    const body = {
      branchId: data.b2,
      name: 'Fracción a entero',
      categoryId: data.categoryId,
      unit: 'libra',
      salePrice: '45.50',
      allowsFraction: false,
    };
    const res = await superadmin.put(`/api/products/${id}`, body);
    assert.equal(res.status, 422);
    assert.match(res.data.error, /existencia con decimales/);
    await output(superadmin, { branchId: data.b2, productId: id, quantity: '0.5' });
    assert.equal((await superadmin.put(`/api/products/${id}`, body)).status, 200);
  });

  test('editar un producto no deja vaciar el precio ni guardar costo sin precio', async () => {
    const id = await createProduct(superadmin, data.b1, { name: 'Precio obligatorio' });
    const base = { branchId: data.b1, name: 'Precio obligatorio', categoryId: data.categoryId, unit: 'libra', allowsFraction: true };
    const empty = await superadmin.put(`/api/products/${id}`, { ...base, salePrice: '', cost: '' });
    assert.equal(empty.status, 422);
    assert.match(empty.data.fields.salePrice, /no se puede dejar vacío/);
    const noPrice = await superadmin.post('/api/products', {
      branchId: data.b1,
      name: 'Costo sin precio',
      categoryId: data.categoryId,
      unit: 'unidad',
      cost: '5',
    });
    assert.equal(noPrice.data.fields.salePrice, 'Ingresar el precio de venta para guardar el costo.');
    assert.equal((await product(superadmin, id, data.b1)).salePriceCents, 4550);
  });

  test('TRUNCATE tampoco borra movimientos, operaciones ni auditoría', async () => {
    await assert.rejects(db.pool.query('TRUNCATE audit_log'), /no admite cambios/);
    await assert.rejects(db.pool.query('TRUNCATE movements'), /no admite cambios/);
    await assert.rejects(db.pool.query('TRUNCATE operations CASCADE'), /no admite cambios/);
  });
});
