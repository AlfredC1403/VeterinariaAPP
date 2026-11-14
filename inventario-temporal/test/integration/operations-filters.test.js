import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let data;
let cashier;
let superadmin;
let vaccine;
let collar;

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

async function product(c, branchId, name, code, overrides = {}) {
  const res = await c.post('/api/products', {
    branchId,
    name,
    code,
    categoryId: data.categoryId,
    unit: 'unidad',
    allowsFraction: false,
    tracksExpiry: false,
    salePrice: '20',
    cost: '10',
    ...overrides,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}
const entry = (c, body) => c.post('/api/operations/entry', { id: newId(), reason: 'Compra', ...body });
const output = (c, body) => c.post('/api/operations/output', { id: newId(), reason: 'Venta', ...body });
const list = async (query = '') => (await cashier.get(`/api/operations?branchId=${data.b1}&pageSize=50${query}`)).data;
const names = (res) => res.items.map((o) => `${o.productName}:${o.reason}`).sort();

describe('filtros de movimientos', () => {
  before(async () => {
    vaccine = await product(cashier, data.b1, 'Vacuna 100% rabia', 'VAC-1', { tracksExpiry: true });
    collar = await product(cashier, data.b1, 'Collar antipulgas', 'COL_2');
    await entry(cashier, { productId: vaccine, quantity: '5', lotCode: 'LOTE-X9', expiresOn: '2099-01-01' });
    await entry(superadmin, { branchId: data.b1, productId: collar, quantity: '3', reason: 'Devolución' });
    await output(cashier, { productId: collar, quantity: '1', reason: 'Merma o daño' });
    await output(superadmin, { branchId: data.b1, productId: vaccine, quantity: '2' });
    // Movimiento de otra sucursal que nunca debe aparecer.
    const other = await product(superadmin, data.b2, 'Vacuna otra sucursal', 'VAC-9');
    await entry(superadmin, { branchId: data.b2, productId: other, quantity: '1', reason: 'Inventario inicial' });
  });

  test('sin filtros lista todo lo de la sucursal', async () => {
    assert.deepEqual(names(await list()), [
      'Collar antipulgas:Devolución',
      'Collar antipulgas:Merma o daño',
      'Vacuna 100% rabia:Compra',
      'Vacuna 100% rabia:Venta',
    ]);
  });

  test('busca por nombre sin importar mayúsculas, por código y por lote', async () => {
    assert.deepEqual(names(await list('&q=COLLAR')), ['Collar antipulgas:Devolución', 'Collar antipulgas:Merma o daño']);
    assert.deepEqual(names(await list('&q=vac-1')), ['Vacuna 100% rabia:Compra', 'Vacuna 100% rabia:Venta']);
    // La salida sale del lote LOTE-X9, así que también aparece.
    assert.deepEqual(names(await list('&q=x9')), ['Vacuna 100% rabia:Compra', 'Vacuna 100% rabia:Venta']);
    assert.equal((await list('&q=nada-que-coincida')).total, 0);
  });

  test('el % y el _ de la búsqueda se toman como texto', async () => {
    assert.deepEqual(names(await list(`&q=${encodeURIComponent('100%')}`)), ['Vacuna 100% rabia:Compra', 'Vacuna 100% rabia:Venta']);
    assert.equal((await list(`&q=${encodeURIComponent('%')}`)).total, 2);
    assert.deepEqual(names(await list('&q=COL_')), ['Collar antipulgas:Devolución', 'Collar antipulgas:Merma o daño']);
    assert.equal((await list('&q=C_L')).total, 0);
  });

  test('filtra por motivo', async () => {
    assert.deepEqual(names(await list(`&reason=${encodeURIComponent('Merma o daño')}`)), ['Collar antipulgas:Merma o daño']);
    assert.deepEqual(names(await list('&reason=Compra')), ['Vacuna 100% rabia:Compra']);
  });

  test('filtra por usuario', async () => {
    assert.deepEqual(names(await list(`&userId=${data.cashierId}`)), ['Collar antipulgas:Merma o daño', 'Vacuna 100% rabia:Compra']);
    assert.deepEqual(names(await list(`&userId=${data.superadminId}&kind=output`)), ['Vacuna 100% rabia:Venta']);
  });

  test('un motivo o usuario que no existe se ignora', async () => {
    assert.equal((await list('&reason=Inventado&userId=no-es-uuid')).total, 4);
  });

  test('los filtros se combinan', async () => {
    assert.deepEqual(names(await list(`&q=vacuna&kind=entry&userId=${data.cashierId}`)), ['Vacuna 100% rabia:Compra']);
    assert.equal((await list(`&q=collar&reason=Compra`)).total, 0);
  });

  test('la lista de usuarios solo trae a quienes registraron algo en la sucursal', async () => {
    const b1 = (await cashier.get(`/api/operations/users?branchId=${data.b1}`)).data.items;
    assert.deepEqual(
      b1.map((u) => u.fullName),
      ['Cajero A', 'Superadmin'],
    );
    const b2 = (await superadmin.get(`/api/operations/users?branchId=${data.b2}`)).data.items;
    assert.deepEqual(
      b2.map((u) => u.id),
      [data.superadminId],
    );
  });

  test('el cajero que pide otra sucursal recibe los usuarios de la suya', async () => {
    const res = await cashier.get(`/api/operations/users?branchId=${data.b2}`);
    assert.deepEqual(
      res.data.items.map((u) => u.fullName),
      ['Cajero A', 'Superadmin'],
    );
  });

  test('el cajero que pide otra sucursal recibe solo movimientos de la suya, en la lista y en el CSV', async () => {
    const res = await cashier.get(`/api/operations?branchId=${data.b2}&pageSize=50&q=vac`);
    assert.equal(res.status, 200);
    assert.deepEqual(names(res.data), ['Vacuna 100% rabia:Compra', 'Vacuna 100% rabia:Venta']);
    const csv = await cashier.get(`/api/export/operations.csv?branchId=${data.b2}&q=vac&reason=Compra`);
    assert.equal(csv.status, 200);
    const lines = csv.data.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[1], /Vacuna 100% rabia/);
    assert.doesNotMatch(csv.data, /otra sucursal/);
  });

  test('el CSV de movimientos usa los mismos filtros', async () => {
    const all = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}`);
    assert.equal(all.status, 200);
    assert.equal(all.data.trim().split('\n').length, 5);
    const filtered = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}&q=collar&kind=output`);
    const lines = filtered.data.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[1], /Collar antipulgas/);
    assert.match(lines[1], /Merma o daño/);
    const none = await superadmin.get(`/api/export/operations.csv?branchId=${data.b1}&userId=${data.ownerId}`);
    assert.equal(none.data.trim().split('\n').length, 1);
  });
});
