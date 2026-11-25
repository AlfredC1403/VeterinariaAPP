import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let data;
let owner;
let cashier;
let b3;
let superadmin;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  b3 = (await superadmin.post('/api/branches', { name: 'Sucursal C' })).data.id;
  owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
});

after(async () => {
  await server?.close();
  await db?.drop();
});

const one = async (sql, params) => (await db.pool.query(sql, params)).rows[0];

async function stockByBranch(name) {
  const { rows } = await db.pool.query(
    `SELECT p.branch_id, coalesce(sum(m.quantity), 0)::text AS stock
       FROM products p LEFT JOIN batches x ON x.product_id = p.id LEFT JOIN movements m ON m.batch_id = x.id
      WHERE p.name = $1 GROUP BY p.branch_id`,
    [name],
  );
  return Object.fromEntries(rows.map((r) => [r.branch_id, r.stock]));
}

const product = (overrides = {}) => ({
  name: 'Dectomax 500ml',
  code: 'DEC-500',
  categoryId: data.categoryId,
  unit: 'unidad',
  salePrice: '3360',
  cost: '2800.75',
  ...overrides,
});

test('el administrador crea el producto en varias sucursales, cada una con su cantidad, y reintentar no lo duplica', async () => {
  const branches = [
    { branchId: data.b1, id: newId(), quantity: '5' },
    { branchId: data.b2, id: newId(), quantity: '' },
    { branchId: b3, id: newId(), quantity: '2' },
  ];
  const body = product({ branches, expiresOn: '2028-01-01', tracksExpiry: true });
  const created = await owner.post('/api/products', body);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.deepEqual(
    created.data.items.map((i) => [i.branchName, i.duplicate]),
    [
      ['Sucursal A', false],
      ['Sucursal B', false],
      ['Sucursal C', false],
    ],
  );
  assert.deepEqual(await stockByBranch('Dectomax 500ml'), { [data.b1]: '5.000', [data.b2]: '0', [b3]: '2.000' });
  // Precio y costo iguales en las tres; la entrada inicial lleva la fecha solo donde hubo cantidad.
  const prices = await db.pool.query(
    `SELECT DISTINCT sale_price_cents, cost_cents FROM product_prices pp JOIN products p ON p.id = pp.product_id WHERE p.name = 'Dectomax 500ml'`,
  );
  assert.deepEqual(prices.rows, [{ sale_price_cents: '336000', cost_cents: '280075' }]);
  const lots = await db.pool.query(
    `SELECT DISTINCT to_char(expires_on, 'YYYY-MM-DD') AS d FROM batches x JOIN products p ON p.id = x.product_id WHERE p.name = 'Dectomax 500ml'`,
  );
  assert.deepEqual(lots.rows, [{ d: '2028-01-01' }]);
  const audits = await one(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'product_created' AND entity_id = ANY($1::text[])`, [
    branches.map((b) => b.id),
  ]);
  assert.equal(audits.n, 3);

  const retried = await owner.post('/api/products', body);
  assert.equal(retried.status, 200);
  assert.equal(retried.data.duplicate, true);
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Dectomax 500ml'`)).n, 3);
});

test('si una sucursal falla no se crea en ninguna, y el error dice cuál', async () => {
  // El nombre ya existe en la Sucursal B.
  const taken = await owner.post(
    '/api/products',
    product({
      name: 'dectomax 500ML',
      code: '',
      branches: [
        { branchId: data.b1, id: newId(), quantity: '1' },
        { branchId: data.b2, id: newId(), quantity: '1' },
      ],
    }),
  );
  assert.equal(taken.status, 422);
  assert.equal(
    taken.data.fields.name,
    'Ya existe un producto con ese nombre en Sucursal A. Cambiar el nombre o quitar la marca de Sucursal A.',
  );

  const fresh = { name: 'Bravecto 20 kg', code: '' };
  const badQuantity = await owner.post(
    '/api/products',
    product({
      ...fresh,
      branches: [
        { branchId: data.b1, id: newId(), quantity: '3' },
        { branchId: data.b2, id: newId(), quantity: '1.5' },
      ],
    }),
  );
  assert.equal(badQuantity.status, 422);
  assert.equal(badQuantity.data.fields[`quantity:${data.b2}`], 'Este producto se maneja por unidad: la cantidad tiene que ser entera.');
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Bravecto 20 kg'`)).n, 0);

  const dateOnly = await owner.post(
    '/api/products',
    product({ ...fresh, expiresOn: '2028-01-01', branches: [{ branchId: data.b1, id: newId(), quantity: '' }] }),
  );
  assert.equal(dateOnly.status, 422);
  assert.match(dateOnly.data.fields.expiresOn, /ingresar la cantidad de alguna sucursal/);

  const none = await owner.post('/api/products', product({ ...fresh, branches: [] }));
  assert.equal(none.data.fields.branches, 'Seleccionar al menos una sucursal.');
  const repeated = await owner.post(
    '/api/products',
    product({
      ...fresh,
      branches: [
        { branchId: data.b1, id: newId() },
        { branchId: data.b1, id: newId() },
      ],
    }),
  );
  assert.equal(repeated.status, 400);
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Bravecto 20 kg'`)).n, 0);
});

test('con fracción, la cantidad de cada sucursal acepta decimales y se guarda exacta', async () => {
  const created = await owner.post(
    '/api/products',
    product({
      name: 'Purina perro adulto',
      code: '',
      unit: 'libra',
      allowsFraction: true,
      salePrice: '25.50',
      branches: [
        { branchId: data.b1, id: newId(), quantity: '10.125' },
        { branchId: data.b2, id: newId(), quantity: '0.5' },
      ],
    }),
  );
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.deepEqual(await stockByBranch('Purina perro adulto'), { [data.b1]: '10.125', [data.b2]: '0.500' });
});

test('el cajero no puede crear en varias sucursales ni copiar, aunque llame directo a la API', async () => {
  const multi = await cashier.post('/api/products', product({ name: 'X', code: '', branches: [{ branchId: data.b1, id: newId() }] }));
  assert.equal(multi.status, 403);
  const source = await one(`SELECT id FROM products WHERE name = 'Dectomax 500ml' AND branch_id = $1`, [data.b1]);
  assert.equal((await cashier.get(`/api/products/${source.id}/copy-targets?branchId=${data.b1}`)).status, 403);
  const copy = await cashier.post(`/api/products/${source.id}/copy`, { branchId: data.b1, branches: [{ branchId: data.b2, id: newId() }] });
  assert.equal(copy.status, 403);
});

test('copiar crea el producto con el mismo código, categoría, unidad, precio y costo en las sucursales que no lo tienen', async () => {
  const created = await owner.post(
    '/api/products',
    product({
      name: 'Ivermectina 1%',
      code: 'IVM-1',
      unit: 'frasco',
      tracksExpiry: true,
      salePrice: '250',
      cost: '180.50',
      branches: [{ branchId: data.b1, id: newId(), quantity: '' }],
    }),
  );
  const sourceId = created.data.items[0].id;
  // Sucursal C ya tiene un producto con el mismo código, con otro nombre.
  await owner.post('/api/products', product({ name: 'Ivomec', code: 'ivm-1', branches: [{ branchId: b3, id: newId() }] }));

  const targets = await owner.get(`/api/products/${sourceId}/copy-targets?branchId=${data.b1}`);
  assert.deepEqual(targets.data.items, [
    { branchId: data.b2, branchName: 'Sucursal B', existing: null },
    { branchId: b3, branchName: 'Sucursal C', existing: { name: 'Ivomec', sameName: false, active: true } },
  ]);

  // Vence: con cantidad hace falta la fecha.
  const noDate = await owner.post(`/api/products/${sourceId}/copy`, {
    branchId: data.b1,
    branches: [{ branchId: data.b2, id: newId(), quantity: '4' }],
  });
  assert.equal(noDate.status, 422);
  assert.equal(noDate.data.fields.expiresOn, 'Este producto vence: seleccionar la fecha de vencimiento.');

  // A una sucursal que ya lo tiene: no se copia a ninguna.
  const clash = await owner.post(`/api/products/${sourceId}/copy`, {
    branchId: data.b1,
    expiresOn: '2027-03-01',
    branches: [
      { branchId: data.b2, id: newId(), quantity: '4' },
      { branchId: b3, id: newId(), quantity: '1' },
    ],
  });
  assert.equal(clash.status, 422);
  assert.equal(clash.data.fields.code, 'Ya existe un producto con ese código en Sucursal C. Quitar la marca de Sucursal C.');
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Ivermectina 1%'`)).n, 1);

  const toSelf = await owner.post(`/api/products/${sourceId}/copy`, { branchId: data.b1, branches: [{ branchId: data.b1, id: newId() }] });
  assert.equal(toSelf.status, 400);

  const copyId = newId();
  const copied = await owner.post(`/api/products/${sourceId}/copy`, {
    branchId: data.b1,
    expiresOn: '2027-03-01',
    branches: [{ branchId: data.b2, id: copyId, quantity: '4' }],
  });
  assert.equal(copied.status, 201, JSON.stringify(copied.data));
  const copy = await one(
    `SELECT p.code, p.unit, p.tracks_expiry, p.category_id, pp.sale_price_cents, pp.cost_cents
       FROM products p JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = p.branch_id WHERE p.id = $1 AND p.branch_id = $2`,
    [copyId, data.b2],
  );
  assert.deepEqual(copy, {
    code: 'IVM-1',
    unit: 'frasco',
    tracks_expiry: true,
    category_id: data.categoryId,
    sale_price_cents: '25000',
    cost_cents: '18050',
  });
  assert.deepEqual(await stockByBranch('Ivermectina 1%'), { [data.b1]: '0', [data.b2]: '4.000' });
  const audit = await one(`SELECT action, branch_id, after_value->>'copiedFrom' AS "copiedFrom" FROM audit_log WHERE entity_id = $1`, [
    copyId,
  ]);
  assert.deepEqual(audit, { action: 'product_copied', branch_id: data.b2, copiedFrom: sourceId });

  const again = await owner.post(`/api/products/${sourceId}/copy`, {
    branchId: data.b1,
    expiresOn: '2027-03-01',
    branches: [{ branchId: data.b2, id: copyId, quantity: '4' }],
  });
  assert.equal(again.status, 200);
  assert.deepEqual(await stockByBranch('Ivermectina 1%'), { [data.b1]: '0', [data.b2]: '4.000' });
});

test('un producto con la categoría desactivada se copia igual, con su categoría', async () => {
  const category = (await owner.post('/api/categories', { name: 'Temporal' })).data;
  const created = await owner.post(
    '/api/products',
    product({ name: 'Collar antipulgas', code: '', categoryId: category.id, branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = created.data.items[0].id;
  assert.equal((await owner.put(`/api/categories/${category.id}`, { name: 'Temporal', active: false })).status, 200);
  const copyId = newId();
  const copied = await owner.post(`/api/products/${sourceId}/copy`, { branchId: data.b1, branches: [{ branchId: b3, id: copyId }] });
  assert.equal(copied.status, 201, JSON.stringify(copied.data));
  assert.equal((await one('SELECT category_id FROM products WHERE id = $1', [copyId])).category_id, category.id);
});

// Renombrar una unidad bloquea la unidad y después sus productos. Copiar tiene que pedir los bloqueos en
// el mismo orden: si bloqueara el producto antes, las dos transacciones se esperarían entre sí (40P01).
test('copiar mientras se renombra la unidad espera su turno y no se traba', async () => {
  const created = await owner.post(
    '/api/products',
    product({ name: 'Oxitetraciclina', code: '', unit: 'frasco', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = created.data.items[0].id;
  const rename = await db.pool.connect();
  try {
    await rename.query('BEGIN');
    await rename.query(`SELECT id FROM units WHERE name = 'frasco' FOR UPDATE`);
    const copying = owner.post(`/api/products/${sourceId}/copy`, { branchId: data.b1, branches: [{ branchId: data.b2, id: newId() }] });
    // Da tiempo a que la copia llegue hasta el bloqueo que le falta.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await rename.query('UPDATE products SET updated_at = now() WHERE id = $1', [sourceId]);
    await rename.query('COMMIT');
    const copied = await copying;
    assert.equal(copied.status, 201, JSON.stringify(copied.data));
  } finally {
    rename.release();
  }
});

const copyBody = (branches, extra = {}) => ({ branchId: data.b1, branches, ...extra });

test('copiar desde una sucursal que no tiene el producto responde que no existe ahí', async () => {
  const created = await owner.post(
    '/api/products',
    product({ name: 'Ketoprofeno', code: '', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = created.data.items[0].id;
  const wrong = await owner.post(`/api/products/${sourceId}/copy`, { branchId: data.b2, branches: [{ branchId: b3, id: newId() }] });
  assert.equal(wrong.status, 404);
  assert.equal((await owner.get(`/api/products/${sourceId}/copy-targets?branchId=${data.b2}`)).status, 404);
});

test('una sucursal desactivada con el formulario abierto: el error dice cuál y cómo seguir', async () => {
  const closed = (await superadmin.post('/api/branches', { name: 'Sucursal Cerrada' })).data.id;
  assert.equal((await superadmin.put(`/api/branches/${closed}`, { name: 'Sucursal Cerrada', active: false })).status, 200);
  const message = 'Sucursal Cerrada está desactivada. Quitar su marca y volver a intentar.';
  const created = await owner.post(
    '/api/products',
    product({
      name: 'Meloxicam',
      code: '',
      branches: [
        { branchId: data.b1, id: newId() },
        { branchId: closed, id: newId() },
      ],
    }),
  );
  assert.equal(created.status, 422);
  assert.equal(created.data.fields.branches, message);
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Meloxicam'`)).n, 0);

  const source = await owner.post(
    '/api/products',
    product({ name: 'Meloxicam', code: '', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = source.data.items[0].id;
  const copied = await owner.post(`/api/products/${sourceId}/copy`, copyBody([{ branchId: closed, id: newId() }]));
  assert.equal(copied.status, 422);
  assert.equal(copied.data.fields.branches, message);
  const targets = await owner.get(`/api/products/${sourceId}/copy-targets?branchId=${data.b1}`);
  assert.equal(
    targets.data.items.some((t) => t.branchId === closed),
    false,
  );
});

test('un producto con la unidad desactivada se copia igual, con su unidad', async () => {
  const unit = (await owner.post('/api/units', { name: 'ampolla' })).data;
  const created = await owner.post(
    '/api/products',
    product({ name: 'Vitamina B12', code: '', unit: 'ampolla', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = created.data.items[0].id;
  assert.equal((await owner.put(`/api/units/${unit.id}`, { name: 'ampolla', active: false })).status, 200);
  const copyId = newId();
  const copied = await owner.post(`/api/products/${sourceId}/copy`, copyBody([{ branchId: data.b2, id: copyId, quantity: '3' }]));
  assert.equal(copied.status, 201, JSON.stringify(copied.data));
  assert.equal((await one('SELECT unit FROM products WHERE id = $1', [copyId])).unit, 'ampolla');
});

test('al copiar, la cantidad acepta decimales solo si el producto se vende por fracción', async () => {
  const loose = await owner.post(
    '/api/products',
    product({ name: 'Concentrado gato', code: '', unit: 'libra', allowsFraction: true, branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const looseCopy = await owner.post(
    `/api/products/${loose.data.items[0].id}/copy`,
    copyBody([
      { branchId: data.b2, id: newId(), quantity: '2.375' },
      { branchId: b3, id: newId(), quantity: '0.1' },
    ]),
  );
  assert.equal(looseCopy.status, 201, JSON.stringify(looseCopy.data));
  assert.deepEqual(await stockByBranch('Concentrado gato'), { [data.b1]: '0', [data.b2]: '2.375', [b3]: '0.100' });

  const whole = await owner.post(
    '/api/products',
    product({ name: 'Jeringa 5 ml', code: '', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const wholeCopy = await owner.post(
    `/api/products/${whole.data.items[0].id}/copy`,
    copyBody([
      { branchId: data.b2, id: newId(), quantity: '2' },
      { branchId: b3, id: newId(), quantity: '1.5' },
    ]),
  );
  assert.equal(wholeCopy.status, 422);
  assert.equal(wholeCopy.data.fields[`quantity:${b3}`], 'Este producto se maneja por unidad: la cantidad tiene que ser entera.');
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Jeringa 5 ml'`)).n, 1);
});

test('copy-targets reconoce el mismo nombre aunque cambien las mayúsculas, y avisa si ese producto está desactivado', async () => {
  const created = await owner.post(
    '/api/products',
    product({ name: 'Shampoo Pulguicida', code: 'SH-1', branches: [{ branchId: data.b1, id: newId() }] }),
  );
  const sourceId = created.data.items[0].id;
  const otherId = newId();
  await owner.post('/api/products', product({ name: 'shampoo pulguicida', code: 'SH-9', branches: [{ branchId: data.b2, id: otherId }] }));
  assert.equal(
    (await owner.put(`/api/products/${otherId}`, product({ name: 'shampoo pulguicida', code: 'SH-9', branchId: data.b2, active: false })))
      .status,
    200,
  );
  const targets = await owner.get(`/api/products/${sourceId}/copy-targets?branchId=${data.b1}`);
  assert.deepEqual(targets.data.items.find((t) => t.branchId === data.b2).existing, {
    name: 'shampoo pulguicida',
    sameName: true,
    active: false,
  });
});

test('un producto desactivado no se copia hasta activarlo', async () => {
  const sourceId = newId();
  await owner.post('/api/products', product({ name: 'Antiparasitario viejo', code: '', branches: [{ branchId: data.b1, id: sourceId }] }));
  await owner.put(`/api/products/${sourceId}`, product({ name: 'Antiparasitario viejo', code: '', branchId: data.b1, active: false }));
  const copied = await owner.post(`/api/products/${sourceId}/copy`, copyBody([{ branchId: data.b2, id: newId() }]));
  assert.equal(copied.status, 409);
  assert.equal(copied.data.error, 'El producto está desactivado. Activarlo primero con Editar producto y después copiarlo.');
  assert.equal((await one(`SELECT count(*)::int AS n FROM products WHERE name = 'Antiparasitario viejo'`)).n, 1);
});
