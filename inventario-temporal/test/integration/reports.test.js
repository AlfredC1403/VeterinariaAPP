import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let data;
let superadmin;
let owner;
let cashier;
let today;
let b3;

const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function categoryId(name) {
  return (await db.pool.query('SELECT id FROM categories WHERE name = $1', [name])).rows[0].id;
}

async function product(branchId, body) {
  const res = await superadmin.post('/api/products', { id: newId(), branchId, categoryId: data.categoryId, unit: 'unidad', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

async function entry(branchId, productId, body) {
  const res = await superadmin.post('/api/operations/entry', { id: newId(), branchId, productId, reason: 'Compra', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  superadmin = client(server.baseUrl);
  owner = client(server.baseUrl);
  cashier = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await owner.login('dueno', 'dueno12345');
  await cashier.login('caja', 'caja12345');
  today = (await owner.get('/api/auth/me')).data.today;
  b3 = (await superadmin.post('/api/branches', { name: 'Sucursal C' })).data.id;

  // Sucursal A: un producto por fracción con costo que redondea, uno con una venta y uno sin existencia.
  const p1 = await product(data.b1, { name: 'Amoxicilina', allowsFraction: true, cost: '10.33', salePrice: '15.50' });
  await entry(data.b1, p1, { quantity: '2.5', unitCost: '10.33' });
  const p2 = await product(data.b1, { name: 'Collar', categoryId: await categoryId('Accesorios'), cost: '100', salePrice: '150' });
  await entry(data.b1, p2, { quantity: '10', unitCost: '100' });
  const sale = await superadmin.post('/api/operations/output', {
    id: newId(),
    branchId: data.b1,
    productId: p2,
    quantity: '3',
    reason: 'Venta',
  });
  assert.equal(sale.status, 201);
  await product(data.b1, { name: 'Sin existencia' });

  // Sucursal B: un lote vencido, una entrada anulada y un producto sin costo que vence pronto.
  const vaccines = await categoryId('Vacunas');
  const p4 = await product(data.b2, { name: 'Vacuna', categoryId: vaccines, tracksExpiry: true, cost: '200', salePrice: '300' });
  await entry(data.b2, p4, { quantity: '20', unitCost: '200', expiresOn: addDays(today, -10) });
  const voided = await entry(data.b2, p4, { quantity: '5', unitCost: '200', expiresOn: addDays(today, 400) });
  assert.equal((await superadmin.post(`/api/operations/${voided}/void`, { id: newId(), reason: 'Se registró dos veces' })).status, 201);
  const p5 = await product(data.b2, { name: 'Desparasitante', tracksExpiry: true, salePrice: '10' });
  await entry(data.b2, p5, { quantity: '6', expiresOn: addDays(today, 5) });

  // Sucursal C: un producto que vence entre el aviso rojo y el amarillo.
  const p6 = await product(b3, { name: 'Vitaminas', tracksExpiry: true, cost: '5', salePrice: '8' });
  await entry(b3, p6, { quantity: '100', unitCost: '5', expiresOn: addDays(today, 60) });

  // Una sucursal desactivada no aparece en los reportes.
  const inactive = (await superadmin.post('/api/branches', { name: 'Cerrada' })).data.id;
  const p7 = await product(inactive, { name: 'Viejo', cost: '1', salePrice: '2' });
  await entry(inactive, p7, { quantity: '1', unitCost: '1' });
  assert.equal((await superadmin.put(`/api/branches/${inactive}`, { name: 'Cerrada', active: false })).status, 200);
});

after(async () => {
  await server.close();
  await db.drop();
});

describe('categorías y unidades', () => {
  test('el administrador agrega categorías y unidades; el cajero no', async () => {
    assert.equal((await owner.post('/api/categories', { name: 'Higiene' })).status, 201);
    const unit = await owner.post('/api/units', { name: '  Galón ' });
    assert.equal(unit.status, 201);
    assert.equal(unit.data.name, 'galón');
    const audit = await db.pool.query(`SELECT user_id, after_value FROM audit_log WHERE action = 'unit_created'`);
    assert.equal(audit.rows.length, 1);
    assert.equal(audit.rows[0].user_id, data.ownerId);
    assert.equal(audit.rows[0].after_value.name, 'galón');

    assert.equal((await cashier.post('/api/categories', { name: 'Otra' })).status, 403);
    assert.equal((await cashier.post('/api/units', { name: 'barril' })).status, 403);
  });

  test('la unidad nueva se puede usar en un producto y no se repite', async () => {
    const me = await owner.get('/api/auth/me');
    assert.ok(me.data.units.includes('galón'));
    assert.ok(me.data.units.includes('unidad'));

    const duplicate = await owner.post('/api/units', { name: 'GALÓN' });
    assert.equal(duplicate.status, 422);
    assert.equal(duplicate.data.fields.name, 'Ya existe una unidad con ese nombre. Elegirla en la lista al crear el producto.');
    // Sin tilde también es la misma unidad, y lo mismo pasa con las categorías.
    assert.equal((await owner.post('/api/units', { name: 'galon' })).data.fields?.name, duplicate.data.fields.name);
    const category = await owner.post('/api/categories', { name: 'HIGIÉNE' });
    assert.equal(category.status, 422);
    assert.equal(category.data.fields.name, 'Ya existe una categoría con ese nombre. Elegirla en la lista al crear el producto.');
    const empty = await owner.post('/api/units', { name: '   ' });
    assert.equal(empty.data.fields.name, 'Ingresar el nombre de la unidad.');
    const long = await owner.post('/api/units', { name: 'x'.repeat(61) });
    assert.equal(long.data.fields.name, 'El nombre admite hasta 60 caracteres.');

    const created = await owner.post('/api/products', {
      id: newId(),
      branchId: data.b1,
      name: 'Desinfectante',
      categoryId: data.categoryId,
      unit: 'galón',
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const unknown = await owner.post('/api/products', {
      id: newId(),
      branchId: data.b1,
      name: 'Otro',
      categoryId: data.categoryId,
      unit: 'barril',
    });
    assert.equal(unknown.status, 422);
    assert.equal(unknown.data.fields.unit, 'Seleccionar la unidad de medida.');
    // Para que el resto de las pruebas vea la sucursal A como la dejó el before.
    await db.pool.query(`UPDATE products SET active = false WHERE name = 'Desinfectante'`);
  });
});

describe('reporte de inventario', () => {
  test('solo el administrador y el superadmin lo ven', async () => {
    for (const path of ['/api/reports/inventory', `/api/reports/movements?from=${today}&to=${today}`]) {
      assert.equal((await cashier.get(path)).status, 403, path);
      assert.equal((await owner.get(path)).status, 200, path);
      assert.equal((await superadmin.get(path)).status, 200, path);
    }
  });

  test('muestra cada sucursal activa con su existencia, su valor y sus alertas', async () => {
    const { data: report } = await owner.get('/api/reports/inventory');
    assert.deepEqual(
      report.branches.map((b) => b.name),
      ['Sucursal A', 'Sucursal B', 'Sucursal C'],
    );
    const a = report.stock.byBranch[data.b1];
    // 2.5 × L 10.33 = L 25.825, que redondea a L 25.83.
    assert.deepEqual(a, {
      products: 3,
      withStock: 2,
      withoutCost: 0,
      withoutPrice: 0,
      low: 2,
      out: 1,
      expired: 0,
      red: 0,
      yellow: 0,
      costCents: 2583 + 70000,
      saleCents: 3875 + 105000,
    });
    const b = report.stock.byBranch[data.b2];
    assert.deepEqual(b, {
      products: 2,
      withStock: 2,
      withoutCost: 1,
      withoutPrice: 0,
      low: 0,
      out: 0,
      expired: 1,
      red: 1,
      yellow: 0,
      costCents: 400000,
      saleCents: 606000,
    });
    const c = report.stock.byBranch[b3];
    assert.equal(c.yellow, 1);
    assert.equal(c.costCents, 50000);
    assert.equal(report.stock.total.products, 6);
    assert.equal(report.stock.total.costCents, 72583 + 400000 + 50000);
    assert.equal(report.stock.total.saleCents, 108875 + 606000 + 80000);
  });

  test('suma por categoría en cada sucursal', async () => {
    const { data: report } = await owner.get('/api/reports/inventory');
    const medicines = report.categories.find((c) => c.name === 'Medicinas');
    assert.deepEqual(medicines.byBranch[data.b1], { products: 2, costCents: 2583, withoutCost: 0 });
    // El desparasitante tiene existencia y no tiene costo: no suma, pero se cuenta para avisarlo.
    assert.deepEqual(medicines.byBranch[data.b2], { products: 1, costCents: 0, withoutCost: 1 });
    assert.deepEqual(medicines.byBranch[b3], { products: 1, costCents: 50000, withoutCost: 0 });
    assert.deepEqual(medicines.total, { products: 4, costCents: 52583, withoutCost: 1 });
    const food = report.categories.find((c) => c.name === 'Alimento');
    assert.deepEqual(food.total, { products: 0, costCents: 0, withoutCost: 0 });
  });
});

describe('reporte de movimientos', () => {
  test('cuenta entradas y salidas del período sin las anuladas', async () => {
    const { status, data: report } = await owner.get(`/api/reports/movements?from=${today}&to=${today}`);
    assert.equal(status, 200);
    const a = report.byBranch[data.b1];
    assert.equal(a.entries, 2);
    assert.equal(a.entryCostCents, 2583 + 100000);
    assert.equal(a.outputs.Venta, 1);
    assert.equal(a.saleCents, 45000);
    const b = report.byBranch[data.b2];
    assert.equal(b.entries, 2);
    assert.equal(b.entryCostCents, 400000);
    assert.equal(b.entriesWithoutCost, 1);
    assert.equal(b.voids, 1);
    assert.equal(report.total.entries, 5);
    assert.equal(report.total.voids, 1);
    assert.equal(Object.keys(report.byBranch).length, 3);
  });

  test('un período sin operaciones da cero', async () => {
    const from = addDays(today, -30);
    const { data: report } = await owner.get(`/api/reports/movements?from=${from}&to=${addDays(today, -20)}`);
    assert.equal(report.total.entries, 0);
    assert.equal(report.total.saleCents, 0);
    assert.equal(report.total.outputs.Venta, 0);
  });

  test('una operación de las 23:30 hora local cuenta en ese día local, aunque en UTC ya sea el siguiente', async () => {
    const yesterday = addDays(today, -1);
    const p = await product(b3, { name: 'Champú', cost: '20', salePrice: '35' });
    await entry(b3, p, { quantity: '4', unitCost: '20', occurredAt: `${yesterday}T22:00:00-06:00` });
    const sale = await superadmin.post('/api/operations/output', {
      id: newId(),
      branchId: b3,
      productId: p,
      quantity: '1',
      reason: 'Venta',
      occurredAt: `${yesterday}T23:30:00-06:00`,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));

    const { data: previous } = await owner.get(`/api/reports/movements?from=${yesterday}&to=${yesterday}`);
    assert.equal(previous.byBranch[b3].entries, 1);
    assert.equal(previous.byBranch[b3].outputs.Venta, 1);
    assert.equal(previous.byBranch[b3].saleCents, 3500);
    const { data: current } = await owner.get(`/api/reports/movements?from=${today}&to=${today}`);
    assert.equal(current.byBranch[b3].outputs.Venta, 0);
  });

  test('pide un período válido', async () => {
    const missing = await owner.get('/api/reports/movements');
    assert.equal(missing.status, 422);
    assert.equal(missing.data.fields.from, 'Seleccionar la fecha Desde.');
    assert.equal(missing.data.fields.to, 'Seleccionar la fecha Hasta.');
    const reversed = await owner.get(`/api/reports/movements?from=${today}&to=${addDays(today, -1)}`);
    assert.equal(reversed.data.fields.to, 'La fecha Hasta tiene que ser igual o posterior a Desde.');
    assert.equal((await owner.get('/api/reports/movements?from=2026-02-30&to=2026-03-01')).status, 422);
  });
});
