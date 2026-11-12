import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';
import { updateCategory, updateUnit } from '../../src/services/catalog.js';

let db;
let server;
let data;
let owner;
let cashier;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  owner = client(server.baseUrl);
  cashier = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  await cashier.login('caja', 'caja12345');
});

after(async () => {
  await server.close();
  await db.drop();
});

const unitId = async (name) => (await db.pool.query('SELECT id FROM units WHERE name = $1', [name])).rows[0].id;

async function createProduct(branchId, body) {
  const res = await owner.post('/api/products', { id: newId(), branchId, categoryId: data.categoryId, unit: 'unidad', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.id;
}

test('la lista de categorías y unidades viene paginada, con cuántos productos activos usan cada una', async () => {
  await createProduct(data.b1, { name: 'Jarabe', unit: 'frasco' });
  await createProduct(data.b2, { name: 'Jarabe', unit: 'frasco' });
  const units = await owner.get('/api/units?page=1&pageSize=10');
  assert.equal(units.status, 200);
  assert.equal(units.data.total, 8);
  assert.equal(units.data.items.length, 8);
  assert.deepEqual(
    units.data.items.find((u) => u.name === 'frasco'),
    { id: await unitId('frasco'), name: 'frasco', active: true, products: 2 },
  );
  const categories = await owner.get('/api/categories');
  assert.equal(categories.data.items.find((c) => c.id === data.categoryId).products, 2);
  for (const path of ['/api/units', '/api/categories']) assert.equal((await cashier.get(path)).status, 403, path);
});

test('al renombrar una unidad cambia en los productos de todas las sucursales', async () => {
  const id = await unitId('frasco');
  assert.equal((await cashier.put(`/api/units/${id}`, { name: 'botella' })).status, 403);
  const res = await owner.put(`/api/units/${id}`, { name: 'Botella', active: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.name, 'botella');
  const { rows } = await db.pool.query(`SELECT DISTINCT unit FROM products WHERE name = 'Jarabe'`);
  assert.deepEqual(rows, [{ unit: 'botella' }]);
  const audit = (await db.pool.query(`SELECT before_value, after_value FROM audit_log WHERE action = 'unit_updated'`)).rows[0];
  assert.equal(audit.before_value.name, 'frasco');
  assert.equal(audit.after_value.productsRenamed, 2);
  const stamps = await db.pool.query(`SELECT bool_and(updated_at > created_at) AS touched FROM products WHERE name = 'Jarabe'`);
  assert.equal(stamps.rows[0].touched, true);

  const taken = await owner.put(`/api/units/${id}`, { name: 'Dósis', active: true });
  assert.equal(taken.status, 422);
  assert.equal(taken.data.fields.name, 'Ya existe otra unidad con ese nombre. Escribir un nombre distinto.');
  // Cambiar solo mayúsculas del mismo nombre no choca consigo misma.
  assert.equal((await owner.put(`/api/units/${id}`, { name: 'BOTELLA', active: true })).status, 200);
  assert.equal((await owner.put(`/api/units/${id}`, { name: '', active: true })).data.fields.name, 'Ingresar el nombre de la unidad.');
  assert.equal((await owner.put(`/api/units/${newId()}`, { name: 'x', active: true })).status, 404);
  assert.equal((await owner.put('/api/units/no-es-id', { name: 'x', active: true })).status, 404);
});

test('una unidad desactivada no se elige para productos nuevos, pero el que la tiene se puede editar', async () => {
  const id = await unitId('tableta');
  const productId = await createProduct(data.b1, { name: 'Meloxicam', unit: 'tableta', salePrice: '5' });
  const off = await owner.put(`/api/units/${id}`, { name: 'tableta', active: false });
  assert.equal(off.data.active, false);
  const me = await owner.get('/api/auth/me');
  assert.ok(!me.data.units.includes('tableta'));

  const created = await owner.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Otro',
    categoryId: data.categoryId,
    unit: 'tableta',
  });
  assert.equal(created.data.fields.unit, 'Seleccionar la unidad de medida.');
  const edited = await owner.put(`/api/products/${productId}`, {
    branchId: data.b1,
    name: 'Meloxicam 15 mg',
    categoryId: data.categoryId,
    unit: 'tableta',
    salePrice: '6',
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));

  assert.equal((await owner.put(`/api/units/${id}`, { name: 'tableta', active: true })).data.active, true);
  assert.ok((await owner.get('/api/auth/me')).data.units.includes('tableta'));
});

test('una categoría se renombra y se desactiva sin perder sus productos', async () => {
  const higiene = (await owner.post('/api/categories', { name: 'Higiene' })).data;
  const productId = await createProduct(data.b2, { name: 'Jabón', categoryId: higiene.id, salePrice: '30' });

  const renamed = await owner.put(`/api/categories/${higiene.id}`, { name: 'Higiene y limpieza', active: true });
  assert.equal(renamed.data.name, 'Higiene y limpieza');
  const taken = await owner.put(`/api/categories/${higiene.id}`, { name: 'medicinas', active: true });
  assert.equal(taken.data.fields.name, 'Ya existe otra categoría con ese nombre. Escribir un nombre distinto.');

  assert.equal((await owner.put(`/api/categories/${higiene.id}`, { name: 'Higiene y limpieza', active: false })).status, 200);
  // Sigue en la sesión, marcada, porque un producto activo la usa: sirve para filtrar el inventario.
  const kept0 = (await owner.get('/api/auth/me')).data.categories.find((c) => c.id === higiene.id);
  assert.deepEqual(kept0, { id: higiene.id, name: 'Higiene y limpieza', active: false });
  const product = await owner.get(`/api/products/${productId}?branchId=${data.b2}`);
  assert.equal(product.data.categoryName, 'Higiene y limpieza');

  const created = await owner.post('/api/products', {
    id: newId(),
    branchId: data.b2,
    name: 'Cloro',
    categoryId: higiene.id,
    unit: 'unidad',
  });
  assert.equal(created.data.fields.categoryId, 'Seleccionar una categoría.');
  const kept = await owner.put(`/api/products/${productId}`, {
    branchId: data.b2,
    name: 'Jabón',
    categoryId: higiene.id,
    unit: 'unidad',
    salePrice: '35',
  });
  assert.equal(kept.status, 200, JSON.stringify(kept.data));

  const audit = await db.pool.query(`SELECT after_value FROM audit_log WHERE action = 'category_updated' ORDER BY created_at`);
  assert.equal(audit.rows.at(-1).after_value.active, false);
  const list = await owner.get('/api/categories');
  assert.deepEqual(list.data.items.at(-1), { id: higiene.id, name: 'Higiene y limpieza', active: false, products: 1 });
});

test('cada cambio guarda solo el dato enviado, y sin cambios no se audita', async () => {
  const cat = (await owner.post('/api/categories', { name: 'Juguetes' })).data;
  const count = async () => Number((await db.pool.query(`SELECT count(*) FROM audit_log WHERE entity_id = $1`, [cat.id])).rows[0].count);
  const created = await count();

  // Un Desactivar abierto antes de que otra persona cambiara el nombre no lo deshace.
  assert.equal((await owner.put(`/api/categories/${cat.id}`, { name: 'Juguetes y premios' })).data.active, true);
  assert.deepEqual((await owner.put(`/api/categories/${cat.id}`, { active: false })).data, {
    id: cat.id,
    name: 'Juguetes y premios',
    active: false,
  });
  // Cambiar el nombre no la vuelve a activar.
  assert.equal((await owner.put(`/api/categories/${cat.id}`, { name: 'Juguetes' })).data.active, false);
  assert.equal(await count(), created + 3);

  const same = await owner.put(`/api/categories/${cat.id}`, { name: 'Juguetes' });
  assert.equal(same.status, 200);
  assert.equal((await owner.put(`/api/categories/${cat.id}`, { active: false })).status, 200);
  assert.equal(await count(), created + 3);

  const unitRes = await owner.put(`/api/units/${await unitId('unidad')}`, {});
  assert.deepEqual(unitRes.data, { id: await unitId('unidad'), name: 'unidad', active: true });
});

test('un nombre que ya tiene una desactivada pide activarla en vez de elegirla', async () => {
  const cat = (await owner.post('/api/categories', { name: 'Temporada' })).data;
  await owner.put(`/api/categories/${cat.id}`, { active: false });
  const again = await owner.post('/api/categories', { name: 'temporada' });
  assert.equal(again.data.fields.name, 'Ya existe una categoría desactivada con ese nombre. Activarla en la tabla de categorías.');
  const other = (await owner.post('/api/categories', { name: 'Ofertas' })).data;
  const rename = await owner.put(`/api/categories/${other.id}`, { name: 'Temporada' });
  assert.equal(rename.data.fields.name, 'Ya existe una categoría desactivada con ese nombre. Activarla en la tabla de categorías.');

  const sobre = (await owner.post('/api/units', { name: 'sobre' })).data;
  await owner.put(`/api/units/${sobre.id}`, { active: false });
  const unit = await owner.post('/api/units', { name: 'Sobre' });
  assert.equal(unit.data.fields.name, 'Ya existe una unidad desactivada con ese nombre. Activarla en la tabla de unidades.');
  assert.equal(
    (await owner.post('/api/units', { name: 'Libra' })).data.fields.name,
    'Ya existe una unidad con ese nombre. Elegirla en la lista al crear el producto.',
  );
});

test('un producto guardado mientras se renombra su unidad espera y pide elegirla otra vez', async () => {
  const actor = (await db.pool.query(`SELECT id FROM users WHERE username = 'dueno'`)).rows[0];
  const pack = (await owner.post('/api/units', { name: 'paquete' })).data;
  const renaming = await db.pool.connect();
  try {
    await renaming.query('BEGIN');
    await updateUnit(renaming, actor, pack.id, { name: 'paquete de 10' });
    const saving = owner.post('/api/products', {
      id: newId(),
      branchId: data.b1,
      name: 'Guantes',
      categoryId: data.categoryId,
      unit: 'paquete',
    });
    // Le da tiempo de llegar al bloqueo de la unidad; sin el bloqueo se guardaría con el nombre viejo.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await renaming.query('COMMIT');
    const res = await saving;
    assert.equal(res.status, 422);
    assert.equal(res.data.fields.unit, 'Seleccionar la unidad de medida.');
  } finally {
    renaming.release();
  }
  assert.equal((await db.pool.query(`SELECT count(*) FROM products WHERE unit = 'paquete'`)).rows[0].count, '0');
});

test('un nombre repetido guardado al mismo tiempo por otra persona da el aviso del campo', async () => {
  const actor = (await db.pool.query(`SELECT id FROM users WHERE username = 'dueno'`)).rows[0];
  const cat = (await owner.post('/api/categories', { name: 'Arena' })).data;
  // Simula que el índice único rechaza el nombre después de la revisión previa.
  const racing = {
    query: (sql, params) =>
      sql.startsWith('UPDATE') ? Promise.reject(Object.assign(new Error('duplicate'), { code: '23505' })) : db.pool.query(sql, params),
  };
  await assert.rejects(updateCategory(racing, actor, cat.id, { name: 'Arena fina' }), (error) => {
    assert.equal(error.fields.name, 'Ya existe otra categoría con ese nombre. Escribir un nombre distinto.');
    return true;
  });
});
