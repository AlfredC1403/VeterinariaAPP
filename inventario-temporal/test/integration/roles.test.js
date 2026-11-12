import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';
import { migrate } from '../../src/db/migrate.js';

let db;
let server;
let data;
let superadmin;
let owner;
let productId;
let entryId;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  superadmin = client(server.baseUrl);
  owner = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await owner.login('dueno', 'dueno12345');
  const created = await superadmin.post('/api/products', {
    branchId: data.b2,
    name: 'Producto de consulta',
    categoryId: data.categoryId,
    unit: 'unidad',
    salePrice: '10',
  });
  productId = created.data.id;
  entryId = (await superadmin.post('/api/operations/entry', { id: newId(), branchId: data.b2, productId, quantity: '3', reason: 'Compra' }))
    .data.id;
});

after(async () => {
  await server.close();
  await db.drop();
});

const product = (branchId) => ({ branchId, name: 'Producto de consulta', categoryId: data.categoryId, unit: 'unidad', salePrice: '12' });

// Rutas de productos, inventario y catálogos, con un cuerpo válido para el administrador y el superadmin.
function inventoryRoutes() {
  return [
    [
      'post',
      '/api/products',
      () => ({ branchId: data.b2, name: `Nuevo ${newId().slice(0, 8)}`, categoryId: data.categoryId, unit: 'unidad' }),
    ],
    ['put', () => `/api/products/${productId}`, () => product(data.b2)],
    ['post', '/api/operations/entry', () => ({ id: newId(), branchId: data.b2, productId, quantity: '1', reason: 'Compra' })],
    ['post', '/api/operations/output', () => ({ id: newId(), branchId: data.b2, productId, quantity: '1', reason: 'Venta' })],
    ['post', () => `/api/operations/${entryId}/void`, () => ({ id: newId(), reason: 'Prueba de permisos' })],
    ['post', '/api/categories', () => ({ name: `Categoría ${newId().slice(0, 8)}` })],
    ['post', '/api/units', () => ({ name: `unidad ${newId().slice(0, 8)}` })],
  ].map(([method, path, body]) => ({ method, path: typeof path === 'function' ? path : () => path, body }));
}

// Rutas de administración, solo para el superadmin.
function adminRoutes() {
  return [
    [
      'post',
      '/api/users',
      () => ({ username: `u${newId().slice(0, 8)}`, fullName: 'Prueba', role: 'cashier', branchId: data.b1, password: 'clave1234' }),
    ],
    ['put', () => `/api/users/${data.cashierId}`, () => ({ username: 'caja', fullName: 'Cajero A', role: 'cashier', branchId: data.b1 })],
    ['post', () => `/api/users/${data.cashierId}/password`, () => ({ password: 'caja12345' })],
    ['post', '/api/branches', () => ({ name: `Sucursal ${newId().slice(0, 8)}` })],
    ['put', () => `/api/branches/${data.b2}`, () => ({ name: 'Sucursal B', active: true })],
    ['put', '/api/settings', () => ({ expiryYellowDays: 90, expiryRedDays: 30, lowStockMin: '5' })],
  ].map(([method, path, body]) => ({ method, path: typeof path === 'function' ? path : () => path, body }));
}

describe('administrador', () => {
  test('ve todas las sucursales y consulta inventario, movimientos y CSV, pero no la auditoría', async () => {
    const me = await owner.get('/api/auth/me');
    assert.equal(me.data.user.role, 'admin');
    assert.equal(me.data.user.branchId, null);
    assert.equal(me.data.permissions['audit.view'], false);
    assert.deepEqual(me.data.branches.map((b) => b.id).sort(), [data.b1, data.b2].sort());
    for (const branchId of [data.b1, data.b2]) {
      for (const path of ['/api/inventory', '/api/inventory/alerts', '/api/inventory/catalog', '/api/operations']) {
        assert.equal((await owner.get(`${path}?branchId=${branchId}`)).status, 200, path);
      }
      assert.equal((await owner.get(`/api/export/inventory.csv?branchId=${branchId}`)).status, 200);
      assert.equal((await owner.get(`/api/export/operations.csv?branchId=${branchId}`)).status, 200);
    }
    const detail = await owner.get(`/api/products/${productId}?branchId=${data.b2}`);
    assert.equal(detail.data.stock, 3000);
    const audit = await owner.get('/api/audit');
    assert.equal(audit.status, 403);
    assert.equal(audit.data.code, 'forbidden');
  });

  test('crea productos en la sucursal que elige y registra entradas, salidas y anulaciones', async () => {
    for (const branchId of [data.b1, data.b2]) {
      const created = await owner.post('/api/products', {
        id: newId(),
        branchId,
        name: `Del administrador ${newId().slice(0, 8)}`,
        categoryId: data.categoryId,
        unit: 'unidad',
        cost: '8',
        salePrice: '10',
        quantity: '4',
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const product = await owner.get(`/api/products/${created.data.id}?branchId=${branchId}`);
      assert.equal(product.data.stock, 4000);
      const other = branchId === data.b1 ? data.b2 : data.b1;
      assert.equal((await owner.get(`/api/products/${created.data.id}?branchId=${other}`)).status, 404);
    }
    const withoutBranch = await owner.post('/api/products', { name: 'Sin sucursal', categoryId: data.categoryId, unit: 'unidad' });
    assert.equal(withoutBranch.status, 422);
    assert.equal(withoutBranch.data.fields.branchId, 'Seleccionar la sucursal del producto.');
    for (const route of inventoryRoutes()) {
      const res = await owner[route.method](route.path(), route.body());
      assert.ok([200, 201].includes(res.status), `${route.method} ${route.path()} ${res.status} ${JSON.stringify(res.data)}`);
    }
    // Para que el superadmin tenga otra entrada que anular en su prueba.
    entryId = (
      await superadmin.post('/api/operations/entry', { id: newId(), branchId: data.b2, productId, quantity: '3', reason: 'Compra' })
    ).data.id;
  });

  test('cada ruta de administración le responde 403 y no cambia nada', async () => {
    const before = (await db.pool.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    for (const route of adminRoutes()) {
      const res = await owner[route.method](route.path(), route.body());
      assert.equal(res.status, 403, `${route.method} ${route.path()}`);
      assert.equal(res.data.code, 'forbidden');
    }
    for (const path of ['/api/users', '/api/branches']) assert.equal((await owner.get(path)).status, 403, path);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n, before);
  });
});

describe('superadmin', () => {
  test('cada ruta de escritura y de administración le funciona', async () => {
    for (const route of [...inventoryRoutes(), ...adminRoutes()]) {
      const res = await superadmin[route.method](route.path(), route.body());
      assert.ok([200, 201].includes(res.status), `${route.method} ${route.path()} ${res.status} ${JSON.stringify(res.data)}`);
    }
  });

  test('crea administradores, cajeros y otros superadmin; solo el cajero lleva sucursal', async () => {
    const create = (role, extra = {}) =>
      superadmin.post('/api/users', { username: `${role}.${newId().slice(0, 6)}`, fullName: role, role, password: 'clave1234', ...extra });
    const ownerUser = await create('admin', { branchId: data.b1 });
    assert.equal(ownerUser.status, 201);
    assert.equal(ownerUser.data.branchId, null);
    const cashierUser = await create('cashier', { branchId: data.b2 });
    assert.equal(cashierUser.data.branchId, data.b2);
    assert.equal((await create('cashier')).data.fields.branchId, 'Seleccionar la sucursal del cajero.');
    assert.equal((await create('superadmin')).status, 201);
    assert.equal((await create('dueño')).data.fields.role, 'Seleccionar un rol.');
    const audit = await superadmin.get('/api/audit?pageSize=10');
    assert.ok(audit.data.items.some((a) => a.action === 'user_created' && a.after.role === 'admin'));
  });
});

describe('migración 004', () => {
  test('admite el rol superadmin, pasa los administradores existentes a superadmin y exige sucursal solo al cajero', async () => {
    const legacy = await createTestDatabase({ migrations: false });
    const dir = await mkdtemp(join(tmpdir(), 'migraciones-'));
    try {
      const source = fileURLToPath(new URL('../../migrations/', import.meta.url));
      const all = (await readdir(source)).filter((f) => f.endsWith('.sql')).sort();
      for (const file of all.filter((f) => f < '004')) await copyFile(join(source, file), join(dir, file));
      await migrate(legacy.pool, dir + '/');
      const insertUser = (username, role, branchId = null) =>
        legacy.pool.query(`INSERT INTO users (username, full_name, password_hash, role, branch_id) VALUES ($1, $1, 'x', $2, $3)`, [
          username,
          role,
          branchId,
        ]);
      const branchId = (await legacy.pool.query(`INSERT INTO branches (name) VALUES ('Centro') RETURNING id`)).rows[0].id;
      await insertUser('viejo.admin', 'admin');
      await insertUser('viejo.cajero', 'cashier', branchId);
      await assert.rejects(insertUser('antes', 'superadmin'), /check constraint/);

      // Las migraciones posteriores también se aplican; esta prueba revisa solo la 004.
      assert.equal((await migrate(legacy.pool))[0], '004_superadmin_role.sql');
      const roles = (await legacy.pool.query('SELECT username, role FROM users ORDER BY username')).rows;
      assert.deepEqual(roles, [
        { username: 'viejo.admin', role: 'superadmin' },
        { username: 'viejo.cajero', role: 'cashier' },
      ]);
      await insertUser('nuevo.super', 'superadmin');
      await insertUser('nuevo.dueno', 'admin');
      await assert.rejects(insertUser('sin.sucursal', 'cashier'), /users_branch_check/);
      await assert.rejects(insertUser('otro.rol', 'gerente'), /users_role_check/);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await legacy.drop();
    }
  });
});
