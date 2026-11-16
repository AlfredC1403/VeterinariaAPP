import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, loginReady, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';
import { UNEXPECTED_MESSAGE } from '../../src/renderer/js/shared/messages.js';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const lastAudit = (db) => auditRows(db).at(-1);
const json = (text) => (text === null ? null : JSON.parse(text));

async function withCatalog(t, username = 'cajero') {
  const ctx = await preparedDb(t);
  const { user } = await loginReady(ctx.sessions, username);
  const call = (name, args) => ctx.api.call(name, args);
  const medicinas = ok(call('categories.create', { name: 'Medicinas' }));
  const alimento = ok(call('categories.create', { name: 'Alimento' }));
  const libra = ok(call('units.create', { name: 'libra' }));
  const pastilla = ok(call('units.create', { name: 'pastilla' }));
  return { ...ctx, user, call, medicinas, alimento, libra, pastilla };
}

const concentrado = (c) => ({
  code: 'ALI-001',
  name: 'Concentrado para cerdo',
  categoryId: c.alimento.id,
  unitId: c.libra.id,
  allowsFraction: true,
  tracksExpiry: false,
  costCents: 850,
  priceCents: 1100,
});

test('crear un producto guarda sus datos y deja la auditoría con lo que se creó', async (t) => {
  const c = await withCatalog(t);
  const created = ok(c.call('products.create', { ...concentrado(c), code: '  ali-001 ', name: ' Concentrado   para cerdo ' }));
  assert.deepEqual(
    [created.code, created.name, created.categoryName, created.unitName, created.priceCents, created.costCents, created.active],
    ['ali-001', 'Concentrado para cerdo', 'Alimento', 'libra', 1100, 850, true],
  );
  const audit = lastAudit(c.db);
  assert.deepEqual(
    [audit.action, audit.entity, audit.entity_id, audit.user_id],
    ['product_created', 'product', String(created.id), c.user.id],
  );
  assert.deepEqual(json(audit.after_value), {
    code: 'ali-001',
    name: 'Concentrado para cerdo',
    categoryName: 'Alimento',
    unitName: 'libra',
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 850,
    priceCents: 1100,
  });
  // El precio es un entero en centavos (RD-26): L 0.01 y L 999,999,999,999.99 entran exactos.
  const cheap = ok(c.call('products.create', { ...concentrado(c), code: 'X1', priceCents: 1, costCents: 0 }));
  assert.deepEqual([cheap.priceCents, cheap.costCents], [1, 0]);
  const big = ok(c.call('products.create', { ...concentrado(c), code: 'X2', priceCents: 99999999999999 }));
  assert.equal(big.priceCents, 99999999999999);
});

test('cada dato inválido se rechaza junto a su campo (RD-22, RD-32)', async (t) => {
  const c = await withCatalog(t, 'administrador');
  ok(c.call('products.create', concentrado(c)));
  const base = { ...concentrado(c), code: 'OTRO' };
  const cases = [
    [{ code: '  ' }, 'code', 'Ingresar el código.'],
    [{ code: 'x'.repeat(21) }, 'code', 'El código admite hasta 20 caracteres.'],
    [{ code: 'ali-001' }, 'code', 'Ya hay un producto o servicio con ese código. Escribir otro.'],
    [{ code: 'ÁLI-001' }, 'code', 'Ya hay un producto o servicio con ese código. Escribir otro.'],
    [{ name: '' }, 'name', 'Ingresar el nombre.'],
    [{ name: 'x'.repeat(81) }, 'name', 'El nombre admite hasta 80 caracteres.'],
    [{ categoryId: null }, 'categoryId', 'Seleccionar la categoría.'],
    [{ categoryId: 999 }, 'categoryId', 'Seleccionar la categoría.'],
    [{ unitId: '1' }, 'unitId', 'Seleccionar la unidad.'],
    [{ costCents: null }, 'costCents', 'Ingresar el costo. Puede ser 0.'],
    [{ costCents: -1 }, 'costCents', 'El monto no puede ser negativo.'],
    [{ priceCents: 0 }, 'priceCents', 'El precio tiene que ser mayor que 0.'],
    [{ priceCents: undefined }, 'priceCents', 'Ingresar el precio.'],
    [{ priceCents: 100000000000000 }, 'priceCents', 'El monto es demasiado grande. El máximo es L 999,999,999,999.99.'],
  ];
  for (const [patch, field, message] of cases) {
    const response = c.call('products.create', { ...base, ...patch });
    assert.deepEqual([response.ok, response.field, response.message], [false, field, message], JSON.stringify(patch));
  }
  // Una casilla que no llega como verdadero o falso, o un monto que no es un entero de centavos, es un error del
  // programa: la persona ve el aviso general y no "El monto no puede ser negativo.".
  for (const patch of [{ allowsFraction: 'si' }, { costCents: 10.5 }, { priceCents: '100' }]) {
    const response = c.call('products.create', { ...base, ...patch });
    assert.deepEqual([response.ok, response.message, response.field], [false, UNEXPECTED_MESSAGE, null], JSON.stringify(patch));
  }
  assert.equal(c.db.prepare('SELECT count(*) FROM items').pluck().get(), 1);
});

test('una categoría o unidad desactivada no se elige, salvo que el producto ya la tenga', async (t) => {
  const c = await withCatalog(t);
  const product = ok(c.call('products.create', concentrado(c)));
  ok(c.call('categories.setActive', { id: c.alimento.id, active: false }));
  const response = c.call('products.create', { ...concentrado(c), code: 'NUEVO' });
  assert.deepEqual(
    [response.field, response.message],
    ['categoryId', 'Esa categoría está desactivada. Elegir otra, o activarla en Categorías y unidades.'],
  );
  // El producto que ya la tiene se sigue cambiando sin elegir otra.
  const updated = ok(c.call('products.update', { id: product.id, ...concentrado(c), priceCents: 1200 }));
  assert.deepEqual([updated.categoryName, updated.categoryActive, updated.priceCents], ['Alimento', false, 1200]);
  const options = ok(c.call('products.options', { categoryId: product.categoryId, unitId: product.unitId }));
  assert.deepEqual(
    options.categories.map((o) => [o.name, o.active]),
    [
      ['Medicinas', true],
      ['Alimento', false],
    ],
  );
  assert.deepEqual(
    ok(c.call('products.options', {})).categories.map((o) => o.name),
    ['Medicinas'],
  );
  assert.equal(ok(c.call('products.options', { allCategories: true })).categories.length, 2);
});

test('cambiar precio, costo y otros datos audita solo lo que cambió, con el valor anterior y el nuevo (RD-33)', async (t) => {
  const c = await withCatalog(t, 'administrador');
  const product = ok(c.call('products.create', concentrado(c)));
  const count = auditRows(c.db).length;
  ok(c.call('products.update', { id: product.id, ...concentrado(c) }));
  assert.equal(auditRows(c.db).length, count, 'sin cambios no se audita');

  c.clock.advance(1);
  const updated = ok(
    c.call('products.update', { id: product.id, ...concentrado(c), priceCents: 1150, costCents: 875, categoryId: c.medicinas.id }),
  );
  assert.deepEqual([updated.priceCents, updated.costCents, updated.categoryName], [1150, 875, 'Medicinas']);
  const audit = lastAudit(c.db);
  assert.equal(audit.action, 'product_updated');
  assert.deepEqual(json(audit.before_value), { categoryName: 'Alimento', costCents: 850, priceCents: 1100 });
  assert.deepEqual(json(audit.after_value), { categoryName: 'Medicinas', costCents: 875, priceCents: 1150 });
  const row = ok(c.call('audit.list', { action: 'product_updated' })).rows[0];
  assert.deepEqual([row.entity, row.targetName, row.actionLabel], ['product', 'Concentrado para cerdo', 'Producto cambiado']);

  // Su propio código con otras mayúsculas sí se puede guardar.
  assert.equal(ok(c.call('products.update', { id: product.id, ...concentrado(c), code: 'Ali-001' })).code, 'Ali-001');
  for (const id of [999, 0, 'x', null])
    assert.match(c.call('products.update', { id, ...concentrado(c) }).message, /^No se encontró el producto/);
});

test('unidades de venta: saco de 100 libras con su precio, sin repetir nombres y con fracción solo si el producto la admite', async (t) => {
  const c = await withCatalog(t);
  const product = ok(c.call('products.create', concentrado(c)));
  const withSack = ok(
    c.call('saleUnits.create', { itemId: product.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }),
  );
  assert.deepEqual(
    withSack.saleUnits.map((s) => [s.name, s.factorMilli, s.priceCents, s.active]),
    [['Saco de 100 libras', 100000, 95000, true]],
  );
  let audit = lastAudit(c.db);
  assert.deepEqual([audit.action, audit.entity_id], ['sale_unit_created', String(product.id)]);
  assert.deepEqual(json(audit.after_value), {
    saleUnitName: 'Saco de 100 libras',
    factorMilli: 100000,
    priceCents: 95000,
    active: true,
    productUnitName: 'libra',
  });
  // La equivalencia se lee con la unidad del producto.
  assert.equal(
    auditDetail({ action: audit.action, after: json(audit.after_value) }),
    'Unidad de venta: Saco de 100 libras. Equivale a: 100 libras. Precio: L 950.00. Activo: sí',
  );

  const cases = [
    [{ name: '' }, 'name', /^Ingresar el nombre de la unidad de venta/],
    [{ name: 'x'.repeat(41) }, 'name', /hasta 40 caracteres/],
    [{ name: 'LIBRA' }, 'name', /^libra ya es la unidad del producto/],
    [{ name: 'saco de 100 LIBRAS' }, 'name', /^El producto ya tiene una unidad de venta con ese nombre/],
    [{ factorMilli: null }, 'factorMilli', /^Ingresar a cuánto equivale/],
    [{ factorMilli: 0 }, 'factorMilli', /mayor que 0/],
    [{ factorMilli: 1000 }, 'factorMilli', /^Para vender 1 libra se usa el precio del producto, que se cambia en Cambiar datos/],
    [{ priceCents: 0 }, 'priceCents', /mayor que 0/],
  ];
  for (const [patch, field, message] of cases) {
    const response = c.call('saleUnits.create', {
      itemId: product.id,
      name: 'Media arroba',
      factorMilli: 12500,
      priceCents: 13000,
      ...patch,
    });
    assert.equal(response.field, field, JSON.stringify(patch));
    assert.match(response.message, message);
  }
  // 12.5 libras: el producto se vende con fracción.
  const sack = withSack.saleUnits[0];
  ok(c.call('saleUnits.create', { itemId: product.id, name: 'Media arroba', factorMilli: 12500, priceCents: 13000 }));

  c.clock.advance(1);
  const changed = ok(c.call('saleUnits.update', { id: sack.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 98000 }));
  assert.equal(changed.saleUnits.find((s) => s.id === sack.id).priceCents, 98000);
  audit = lastAudit(c.db);
  assert.equal(audit.action, 'sale_unit_updated');
  assert.deepEqual(json(audit.before_value), { saleUnitName: 'Saco de 100 libras', priceCents: 95000, productUnitName: 'libra' });
  assert.deepEqual(json(audit.after_value), { saleUnitName: 'Saco de 100 libras', priceCents: 98000, productUnitName: 'libra' });
  // 0.5 libras sí vale: es menos que la unidad del producto. Y un factor que no es entero es error del programa.
  assert.equal(
    ok(c.call('saleUnits.update', { id: sack.id, name: 'Media libra', factorMilli: 500, priceCents: 600 })).saleUnits[0].factorMilli,
    500,
  );
  assert.equal(c.call('saleUnits.update', { id: sack.id, name: 'Saco', factorMilli: 1.5, priceCents: 600 }).message, UNEXPECTED_MESSAGE);
  const single = c.call('saleUnits.update', { id: sack.id, name: 'Saco', factorMilli: 1000, priceCents: 600 });
  assert.deepEqual([single.field, single.message.startsWith('Para vender 1 libra')], ['factorMilli', true]);
  ok(c.call('saleUnits.update', { id: sack.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 98000 }));

  // No se quita la fracción mientras una unidad de venta activa tenga decimales.
  const noFraction = c.call('products.update', { id: product.id, ...concentrado(c), allowsFraction: false });
  assert.equal(noFraction.field, 'allowsFraction');
  assert.match(noFraction.message, /^La unidad de venta Media arroba equivale a una cantidad con decimales/);

  const half = changed.saleUnits.find((s) => s.name === 'Media arroba');
  const off = ok(c.call('saleUnits.setActive', { id: half.id, active: false }));
  assert.equal(off.saleUnits.find((s) => s.id === half.id).active, false);
  assert.equal(lastAudit(c.db).action, 'sale_unit_deactivated');
  ok(c.call('products.update', { id: product.id, ...concentrado(c), allowsFraction: false }));
  // Sin fracción, una unidad con decimales no se activa ni se crea.
  assert.match(c.call('saleUnits.setActive', { id: half.id, active: true }).message, /número entero/);
  assert.equal(
    c.call('saleUnits.create', { itemId: product.id, name: 'Cuarto', factorMilli: 25500, priceCents: 100 }).field,
    'factorMilli',
  );
  // Con un nombre de una desactivada, se avisa que se active.
  assert.match(
    c.call('saleUnits.create', { itemId: product.id, name: 'media arroba', factorMilli: 12000, priceCents: 100 }).message,
    /desactivada con ese nombre/,
  );
  // La lista muestra solo las activas.
  const listed = ok(c.call('products.list', {})).rows[0];
  assert.deepEqual(
    listed.saleUnits.map((s) => s.name),
    ['Saco de 100 libras'],
  );
});

test('desactivar conserva el producto y su historial, y lo saca de la búsqueda de activos (RD-27)', async (t) => {
  const c = await withCatalog(t);
  const product = ok(c.call('products.create', concentrado(c)));
  ok(c.call('saleUnits.create', { itemId: product.id, name: 'Saco', factorMilli: 100000, priceCents: 95000 }));
  const off = ok(c.call('products.setActive', { id: product.id, active: false }));
  assert.equal(off.active, false);
  assert.equal(lastAudit(c.db).action, 'product_deactivated');
  assert.equal(ok(c.call('products.list', { search: 'cerdo' })).total, 0);
  assert.equal(ok(c.call('products.list', { search: 'cerdo', status: 'inactive' })).total, 1);
  assert.equal(ok(c.call('products.list', { search: 'cerdo', status: 'all' })).total, 1);
  // Se conserva todo: sus datos, sus unidades de venta y su auditoría.
  const kept = ok(c.call('products.get', { id: product.id }));
  assert.deepEqual([kept.name, kept.saleUnits.length], ['Concentrado para cerdo', 1]);
  assert.ok(auditRows(c.db).filter((r) => r.entity === 'product' && r.entity_id === String(product.id)).length >= 3);
  // El código sigue ocupado, con un aviso que dice dónde está.
  assert.match(c.call('products.create', concentrado(c)).message, /desactivado con ese código/);
  assert.equal(ok(c.call('products.setActive', { id: product.id, active: true })).active, true);
  assert.equal(lastAudit(c.db).action, 'product_activated');
  assert.equal(c.db.prepare('SELECT count(*) FROM items').pluck().get(), 1);
});

test('la lista busca por nombre o código sin tildes ni mayúsculas, filtra por categoría y pagina', async (t) => {
  const c = await withCatalog(t);
  ok(c.call('products.create', concentrado(c)));
  ok(
    c.call('products.create', {
      ...concentrado(c),
      code: 'MED-014',
      name: 'Meloxicam 15 mg',
      categoryId: c.medicinas.id,
      unitId: c.pastilla.id,
      allowsFraction: false,
      tracksExpiry: true,
      priceCents: 1800,
    }),
  );
  ok(c.call('products.create', { ...concentrado(c), code: 'VAC_1', name: 'Vacúna 100%', categoryId: c.medicinas.id }));
  const names = (args) => ok(c.call('products.list', args)).rows.map((r) => r.name);
  assert.deepEqual(names({}), ['Concentrado para cerdo', 'Meloxicam 15 mg', 'Vacúna 100%']);
  assert.deepEqual(names({ search: 'med-0' }), ['Meloxicam 15 mg']);
  assert.deepEqual(names({ search: 'VACUNA' }), ['Vacúna 100%']);
  // % y _ se buscan como texto, no como comodines.
  assert.deepEqual(names({ search: '100%' }), ['Vacúna 100%']);
  assert.deepEqual(names({ search: 'C_1' }), ['Vacúna 100%']);
  assert.deepEqual(names({ search: '_' }), ['Vacúna 100%']);
  assert.deepEqual(names({ categoryId: c.medicinas.id }), ['Meloxicam 15 mg', 'Vacúna 100%']);
  assert.equal(c.call('products.list', { categoryId: 'x' }).field, 'categoryId');
  const page = ok(c.call('products.list', { page: 2, pageSize: 10 }));
  assert.deepEqual([page.page, page.pageSize, page.total], [1, 10, 3]);
  // La lista de categorías cuenta los productos activos de cada una.
  const counts = ok(c.call('categories.list', {})).rows.map((r) => [r.name, r.products]);
  assert.deepEqual(counts, [
    ['Alimento', 1],
    ['Medicinas', 2],
  ]);
});

test('500 productos: buscar por nombre y por código tarda menos de medio segundo', async (t) => {
  const c = await withCatalog(t);
  const insert = c.db.prepare(
    `INSERT INTO items (kind, code, code_key, name, name_key, category_id, unit_id, allows_fraction, tracks_expiry, cost_cents,
       price_cents, created_at, updated_at) VALUES ('product', ?, ?, ?, ?, ?, ?, 0, 1, 100, 200, '2026-11-16', '2026-11-16')`,
  );
  c.db.transaction(() => {
    for (let i = 1; i <= 500; i += 1) {
      const code = `P-${String(i).padStart(4, '0')}`;
      const name = `Producto número ${i} ${i % 2 ? 'Ivermectina' : 'Concentrado'}`;
      insert.run(code, code.toLowerCase(), name, name.toLowerCase().replace('ú', 'u'), c.medicinas.id, c.pastilla.id);
    }
  })();
  for (const search of ['ivermectina', 'P-0250', 'numero 49', 'no existe']) {
    const start = performance.now();
    const result = ok(c.call('products.list', { search, pageSize: 25 }));
    const ms = performance.now() - start;
    assert.ok(ms < 500, `${search}: ${ms.toFixed(1)} ms`);
    if (search === 'P-0250') assert.deepEqual([result.total, result.rows[0].code], [1, 'P-0250']);
    if (search === 'ivermectina') assert.equal(result.total, 250);
  }
});

test('el superadmin consulta productos pero no los crea ni los cambia (RD-32)', async (t) => {
  const c = await withCatalog(t);
  const product = ok(c.call('products.create', concentrado(c)));
  c.sessions.logout();
  await c.sessions.login({ username: 'moises', password: 'clave-super-1' });
  assert.equal(ok(c.call('products.list', {})).total, 1);
  assert.equal(ok(c.call('products.get', { id: product.id })).name, 'Concentrado para cerdo');
  const count = auditRows(c.db).length;
  for (const [name, args] of [
    ['products.create', { ...concentrado(c), code: 'NUEVO' }],
    ['products.update', { id: product.id, ...concentrado(c), priceCents: 1 }],
    ['products.setActive', { id: product.id, active: false }],
    ['saleUnits.create', { itemId: product.id, name: 'Saco', factorMilli: 1000, priceCents: 1 }],
  ]) {
    const response = c.call(name, args);
    assert.deepEqual([response.ok, response.message], [false, FORBIDDEN], name);
  }
  assert.equal(auditRows(c.db).length, count);
  assert.equal(ok(c.call('products.get', { id: product.id })).priceCents, 1100);
});

test('la unidad no se cambia si el producto tiene unidades de venta, ni activas ni desactivadas', async (t) => {
  const c = await withCatalog(t, 'administrador');
  const product = ok(c.call('products.create', concentrado(c)));
  // Sin unidades de venta, la unidad se cambia.
  assert.equal(ok(c.call('products.update', { id: product.id, ...concentrado(c), unitId: c.pastilla.id })).unitName, 'pastilla');
  ok(c.call('products.update', { id: product.id, ...concentrado(c) }));
  const withSack = ok(c.call('saleUnits.create', { itemId: product.id, name: 'Saco', factorMilli: 100000, priceCents: 95000 }));
  const locked = [
    'unitId',
    'Este producto ya tiene unidades de venta, que equivalen a libras. La unidad no se puede cambiar: dejar libra o crear otro producto con la unidad nueva.',
  ];
  let response = c.call('products.update', { id: product.id, ...concentrado(c), unitId: c.pastilla.id });
  assert.deepEqual([response.field, response.message], locked);
  ok(c.call('saleUnits.setActive', { id: withSack.saleUnits[0].id, active: false }));
  const count = auditRows(c.db).length;
  response = c.call('products.update', { id: product.id, ...concentrado(c), unitId: c.pastilla.id, priceCents: 1 });
  assert.deepEqual([response.field, response.message], locked);
  // No se guardó nada de ese cambio, tampoco el precio.
  const kept = ok(c.call('products.get', { id: product.id }));
  assert.deepEqual([kept.unitName, kept.priceCents, auditRows(c.db).length], ['libra', 1100, count]);
  // Los otros datos se siguen cambiando con la misma unidad.
  assert.equal(ok(c.call('products.update', { id: product.id, ...concentrado(c), priceCents: 1200 })).priceCents, 1200);
});

test('un producto tiene como máximo 10 unidades de venta, contando las desactivadas (RD-18)', async (t) => {
  const c = await withCatalog(t);
  const product = ok(c.call('products.create', concentrado(c)));
  let current;
  for (let i = 2; i <= 11; i += 1) {
    current = ok(c.call('saleUnits.create', { itemId: product.id, name: `Bolsa de ${i}`, factorMilli: i * 1000, priceCents: i * 1000 }));
  }
  assert.equal(current.saleUnits.length, 10);
  ok(c.call('saleUnits.setActive', { id: current.saleUnits[0].id, active: false }));
  const count = auditRows(c.db).length;
  const response = c.call('saleUnits.create', { itemId: product.id, name: 'Saco', factorMilli: 100000, priceCents: 95000 });
  assert.deepEqual(
    [response.ok, response.field, response.message],
    [false, null, 'El producto ya tiene 10 unidades de venta, que es el máximo. Cambiar una que ya no se use, con Cambiar en su fila.'],
  );
  assert.equal(c.db.prepare('SELECT count(*) FROM item_sale_units').pluck().get(), 10);
  assert.equal(auditRows(c.db).length, count);
  // Se cambia una que ya no se usa.
  const changed = ok(c.call('saleUnits.update', { id: current.saleUnits[0].id, name: 'Saco', factorMilli: 100000, priceCents: 95000 }));
  assert.ok(changed.saleUnits.some((s) => s.name === 'Saco'));
});

test('un producto que no existe responde con su código, para que la pantalla lo distinga de un fallo', async (t) => {
  const c = await withCatalog(t);
  for (const id of [999, 0, 'x']) {
    const response = c.call('products.get', { id });
    assert.deepEqual([response.ok, response.code], [false, 'product_not_found'], String(id));
  }
});
