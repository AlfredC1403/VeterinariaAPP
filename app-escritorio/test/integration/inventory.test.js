import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeClock, loginReady, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';
import { ALREADY_VOIDED, IN_ONLY_COUNT, NOT_EXPIRED_LOT, OPERATION_REPEATED } from '../../src/renderer/js/shared/inventory.js';
import { EXPIRY_STOCK, FACTOR_LOCKED, FRACTION_STOCK } from '../../src/renderer/js/shared/items.js';
import { MAX_QUANTITY_MILLI } from '../../src/renderer/js/shared/quantity.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const fails = (response, field, message) => {
  assert.equal(response.ok, false);
  assert.deepEqual([response.field, response.message], [field, message]);
};
const uuid = () => crypto.randomUUID();

// Hoy en Honduras es 2026-11-15 (el reloj de prueba empieza a las 09:00 de allá).
async function withProducts(t, { username = 'cajero', clock } = {}) {
  const ctx = await preparedDb(t, clock ? { clock } : {});
  const { user } = await loginReady(ctx.sessions, username);
  const call = (name, args) => ctx.api.call(name, args);
  const medicinas = ok(call('categories.create', { name: 'Medicinas' }));
  const alimento = ok(call('categories.create', { name: 'Alimento' }));
  const libra = ok(call('units.create', { name: 'libra' }));
  const pastilla = ok(call('units.create', { name: 'pastilla' }));
  const product = (args) =>
    ok(
      call('products.create', {
        categoryId: medicinas.id,
        unitId: pastilla.id,
        allowsFraction: false,
        tracksExpiry: true,
        costCents: 100,
        priceCents: 200,
        ...args,
      }),
    );
  const meloxicam = product({ code: 'MED-001', name: 'Meloxicam 15 mg' });
  const concentrado = product({
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: alimento.id,
    unitId: libra.id,
    allowsFraction: true,
    tracksExpiry: false,
  });
  return { ...ctx, user, call, medicinas, alimento, libra, pastilla, product, meloxicam, concentrado };
}

const entry = (c, itemId, quantityMilli, expiresOn, extra = {}) =>
  c.call('inventory.entry', { id: uuid(), itemId, quantityMilli, unitCostCents: 100, expiresOn, ...extra });
const adjust = (c, itemId, quantityMilli, extra = {}) =>
  c.call('inventory.adjust', { id: uuid(), itemId, quantityMilli, direction: 'out', reason: 'damaged', ...extra });

// La existencia que muestra la app tiene que ser la suma de los movimientos (RD-28).
function assertStock(c, itemId, expected) {
  const sum = c.db.prepare('SELECT coalesce(sum(qty_milli), 0) FROM inventory_movements WHERE item_id = ?').pluck().get(itemId);
  const item = ok(c.call('inventory.get', { id: itemId }));
  assert.equal(sum, expected);
  assert.equal(item.stockMilli, expected);
  assert.equal(
    item.lots.reduce((s, l) => s + l.stockMilli, 0),
    expected,
  );
  return item;
}

const lotsOf = (item) => item.lots.map((l) => [l.expiresOn, l.stockMilli]);

test('entradas en tres lotes, salida que cruza dos, ajuste y anulación: la existencia es la suma en cada paso', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  ok(entry(c, id, 10000, '2027-03-01'));
  assertStock(c, id, 10000);
  ok(entry(c, id, 5000, '2026-12-20'));
  const third = { id: uuid(), itemId: id, quantityMilli: 8000, unitCostCents: 90, expiresOn: '2027-06-30' };
  ok(c.call('inventory.entry', third));
  let item = assertStock(c, id, 23000);
  // Primero el que vence antes.
  assert.deepEqual(lotsOf(item), [
    ['2026-12-20', 5000],
    ['2027-03-01', 10000],
    ['2027-06-30', 8000],
  ]);
  // Una salida de 7 toma los 5 del lote de diciembre y 2 del de marzo (FEFO).
  ok(adjust(c, id, 7000, { reason: 'lost' }));
  item = assertStock(c, id, 16000);
  assert.deepEqual(lotsOf(item), [
    ['2027-03-01', 8000],
    ['2027-06-30', 8000],
  ]);
  // Un conteo que encontró 2 más en el lote de junio.
  ok(
    c.call('inventory.adjust', { id: uuid(), itemId: id, direction: 'in', reason: 'count', quantityMilli: 2000, expiresOn: '2027-06-30' }),
  );
  assertStock(c, id, 18000);
  // Anular la tercera entrada devuelve sus 8 al lote de junio.
  ok(c.call('inventory.void', { id: uuid(), operationId: third.id, reason: 'Se registró dos veces' }));
  item = assertStock(c, id, 10000);
  assert.deepEqual(lotsOf(item), [
    ['2027-03-01', 8000],
    ['2027-06-30', 2000],
  ]);
  // Una salida de un lote elegido, aunque no sea el que vence primero.
  const lotJune = item.lots[1].id;
  ok(adjust(c, id, 1000, { lotId: lotJune, reason: 'damaged' }));
  assert.deepEqual(lotsOf(assertStock(c, id, 9000)), [
    ['2027-03-01', 8000],
    ['2027-06-30', 1000],
  ]);
});

test('fracciones: entrar 2 sacos y sacar 7.5 libras deja 192.5 libras', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  const saco = ok(c.call('saleUnits.create', { itemId: id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }))
    .saleUnits[0];
  ok(entry(c, id, 2000, null, { saleUnitId: saco.id, unitCostCents: 80000 }));
  assertStock(c, id, 200000);
  ok(adjust(c, id, 7500, { reason: 'damaged' }));
  const item = assertStock(c, id, 192500);
  assert.deepEqual(lotsOf(item), [[null, 192500]]);
  // Medio saco son 50 libras; un tercio de una unidad de 1.5 libras no da milésimas exactas.
  ok(entry(c, id, 500, null, { saleUnitId: saco.id }));
  assertStock(c, id, 242500);
  const odd = ok(c.call('saleUnits.create', { itemId: id, name: 'Bolsa', factorMilli: 1500, priceCents: 100 })).saleUnits[0];
  fails(
    entry(c, id, 1, null, { saleUnitId: odd.id }),
    'quantityMilli',
    'La cantidad en libras quedaría con más de 3 decimales. Escribir otra cantidad.',
  );
  ok(entry(c, id, 2, null, { saleUnitId: odd.id }));
  assertStock(c, id, 242503);
  // El historial guarda lo escrito: 2 sacos con su costo por saco.
  const kardex = ok(c.call('inventory.kardex', { itemId: id }));
  const first = kardex.rows.at(-1);
  assert.deepEqual(
    [first.kind, first.enteredUnitName, first.enteredQtyMilli, first.unitCostCents, first.qtyMilli, first.balanceMilli],
    ['entry', 'Saco de 100 libras', 2000, 80000, 200000, 200000],
  );
  assert.equal(kardex.rows[0].balanceMilli, 242503);
});

test('cada dato inválido de una entrada se rechaza junto a su campo (RD-22, RD-32)', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  fails(entry(c, id, null, '2027-01-01'), 'quantityMilli', 'Ingresar la cantidad.');
  fails(entry(c, id, 0, '2027-01-01'), 'quantityMilli', 'La cantidad tiene que ser mayor que 0.');
  fails(entry(c, id, 1500, '2027-01-01'), 'quantityMilli', 'Este producto se maneja por unidad: la cantidad tiene que ser entera.');
  fails(entry(c, id, 10 ** 14, '2027-01-01'), 'quantityMilli', 'La cantidad es demasiado grande.');
  fails(entry(c, id, 1000, '2027-01-01', { unitCostCents: null }), 'unitCostCents', 'Ingresar el costo. Puede ser 0.');
  fails(entry(c, id, 1000, '2027-01-01', { unitCostCents: -1 }), 'unitCostCents', 'El monto no puede ser negativo.');
  fails(entry(c, id, 1000, ''), 'expiresOn', 'Este producto lleva vencimiento: ingresar la fecha del lote.');
  fails(entry(c, id, 1000, '2027-02-30'), 'expiresOn', 'La fecha 2027-02-30 no existe. Revisar el día y el mes.');
  fails(entry(c, id, 1000, '30/02/2027'), 'expiresOn', 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.');
  fails(entry(c, id, 1000, '2026-11-14'), 'expiresOn', 'La fecha de vencimiento ya pasó (hoy es 2026-11-15). Revisar la fecha del lote.');
  assert.match(entry(c, id, 1000, '2101-01-01').message, /^La fecha tiene que estar entre \d{4}-01-01 y 2100-12-31\.$/);
  fails(entry(c, c.concentrado.id, 1000, '2027-01-01'), 'expiresOn', 'Este producto no lleva vencimiento. Dejar la fecha vacía.');
  fails(entry(c, id, 1000, '2027-01-01', { saleUnitId: 999 }), 'saleUnitId', 'Seleccionar la unidad de la lista.');
  // Hoy vale: vence hoy, todavía no está vencido.
  ok(entry(c, id, 1000, '2026-11-15'));
  ok(c.call('products.setActive', { id, active: false }));
  fails(entry(c, id, 1000, '2027-01-01'), null, 'El producto está desactivado. Activarlo en Productos antes de registrar mercadería.');
  // Un producto que no existe, y un servicio, no tienen inventario.
  const service = ok(c.call('services.create', { code: 'S-1', name: 'Consulta', priceCents: 1000 }));
  for (const itemId of [999, service.id]) {
    const response = entry(c, itemId, 1000, '2027-01-01');
    assert.deepEqual([response.ok, response.code], [false, 'product_not_found']);
  }
});

test('cada dato inválido de un ajuste o una anulación se rechaza junto a su campo', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  ok(entry(c, id, 5000, '2027-01-01'));
  ok(entry(c, id, 3000, '2027-02-01'));
  fails(adjust(c, id, 1000, { direction: 'sumar' }), 'direction', 'Elegir si el ajuste suma o resta.');
  fails(adjust(c, id, 1000, { reason: 'robo' }), 'reason', 'Seleccionar el motivo del ajuste.');
  fails(adjust(c, id, 1000, { direction: 'in', reason: 'expired', expiresOn: '2027-01-01' }), 'reason', IN_ONLY_COUNT);
  fails(adjust(c, id, 9000), 'quantityMilli', 'Solo hay 8 pastillas en existencia. Escribir esa cantidad o menos.');
  const lot = ok(c.call('inventory.get', { id })).lots[1];
  fails(adjust(c, id, 4000, { lotId: lot.id }), 'quantityMilli', 'Ese lote solo tiene 3 pastillas. Escribir esa cantidad o menos.');
  fails(adjust(c, id, 1000, { lotId: 999 }), 'lotId', 'Seleccionar el lote de la lista.');
  fails(adjust(c, id, 1000, { note: 'x'.repeat(301) }), 'note', 'La nota admite hasta 300 caracteres.');
  fails(
    adjust(c, id, 1000, { direction: 'in', reason: 'count' }),
    'expiresOn',
    'Este producto lleva vencimiento: ingresar la fecha del lote.',
  );
  // Un conteo puede sumar a un lote ya vencido.
  ok(adjust(c, id, 1000, { direction: 'in', reason: 'count', expiresOn: '2026-01-01' }));
  ok(adjust(c, id, 9000, { note: '  se mojaron  ' }));
  fails(adjust(c, c.concentrado.id, 1000), 'quantityMilli', 'Este producto no tiene existencia para restar.');
  // Anulaciones.
  const done = { id: uuid(), operationId: ok(c.call('inventory.kardex', { itemId: id })).rows[0].id, reason: '' };
  fails(c.call('inventory.void', done), 'reason', 'Escribir el motivo de la anulación, por ejemplo Se registró en el producto equivocado.');
  fails(c.call('inventory.void', { ...done, reason: 'x'.repeat(301) }), 'reason', 'El motivo admite hasta 300 caracteres.');
  ok(c.call('inventory.void', { ...done, reason: 'No se mojaron' }));
  fails(c.call('inventory.void', { ...done, id: uuid(), reason: 'Otra vez' }), null, ALREADY_VOIDED);
  const voidRow = ok(c.call('inventory.kardex', { itemId: id })).rows[0];
  assert.equal(voidRow.kind, 'void');
  fails(
    c.call('inventory.void', { id: uuid(), operationId: voidRow.id, reason: 'x' }),
    null,
    'Una anulación no se anula. Para volver a sumar o restar, registrar una entrada o hacer un ajuste.',
  );
  fails(
    c.call('inventory.void', { id: uuid(), operationId: uuid(), reason: 'x' }),
    null,
    'No se encontró la operación. Volver a abrir el producto para ver el historial actual.',
  );
});

test('una entrada de la que ya salió algo no se anula: la existencia quedaría negativa', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  const first = { id: uuid(), itemId: id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  ok(c.call('inventory.entry', first));
  ok(adjust(c, id, 2000));
  fails(
    c.call('inventory.void', { id: uuid(), operationId: first.id, reason: 'Error' }),
    null,
    'No se puede anular: del lote que vence el 2027-01-01 ya salió parte de lo que entró y solo quedan 3 pastillas. Para corregir, hacer un ajuste.',
  );
  assertStock(c, id, 3000);
  // Anular la salida primero devuelve las 2 al lote, y entonces la entrada sí se anula.
  const out = ok(c.call('inventory.kardex', { itemId: id })).rows[0];
  ok(c.call('inventory.void', { id: uuid(), operationId: out.id, reason: 'No se dañaron' }));
  ok(c.call('inventory.void', { id: uuid(), operationId: first.id, reason: 'Producto equivocado' }));
  assertStock(c, id, 0);
});

test('un reintento con el mismo id no duplica la operación; otro uso del id se rechaza (RD-30)', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  const args = { id: uuid().toUpperCase(), itemId: id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  assert.equal(ok(c.call('inventory.entry', args)).duplicate, false);
  const again = ok(c.call('inventory.entry', args));
  assert.deepEqual([again.duplicate, again.stockMilli], [true, 5000]);
  assert.equal(ok(c.call('inventory.entry', { ...args, id: args.id.toLowerCase() })).duplicate, true);
  assertStock(c, id, 5000);
  fails(c.call('inventory.adjust', { ...args, direction: 'out', reason: 'lost' }), null, OPERATION_REPEATED);
  fails(c.call('inventory.entry', { ...args, itemId: c.concentrado.id, expiresOn: null }), null, OPERATION_REPEATED);
  const adj = { id: uuid(), itemId: id, quantityMilli: 1000, direction: 'out', reason: 'lost' };
  ok(c.call('inventory.adjust', adj));
  assert.equal(ok(c.call('inventory.adjust', adj)).duplicate, true);
  const voidArgs = { id: uuid(), operationId: adj.id, reason: 'Apareció' };
  ok(c.call('inventory.void', voidArgs));
  assert.equal(ok(c.call('inventory.void', voidArgs)).duplicate, true);
  assertStock(c, id, 5000);
  // Otro usuario con el mismo id: es otra operación.
  c.sessions.logout();
  await loginReady(c.sessions, 'administrador');
  fails(c.call('inventory.entry', args), null, OPERATION_REPEATED);
  // Un id que no es UUID es un error del programa, no de la persona.
  const bad = c.call('inventory.entry', { ...args, id: 'abc' });
  assert.equal(bad.ok, false);
  assert.equal(c.logged.length, 1);
});

test('el superadmin consulta el inventario pero no registra, ajusta ni anula (RD-32)', async (t) => {
  const c = await withProducts(t);
  const op = { id: uuid(), itemId: c.meloxicam.id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  ok(c.call('inventory.entry', op));
  c.sessions.logout();
  await c.sessions.login({ username: 'moises', password: 'clave-super-1' });
  assert.equal(ok(c.call('inventory.list', {})).total, 2);
  assert.equal(ok(c.call('inventory.get', { id: c.meloxicam.id })).stockMilli, 5000);
  assert.equal(ok(c.call('inventory.kardex', { itemId: c.meloxicam.id })).total, 1);
  ok(c.call('inventory.summary', {}));
  for (const [name, args] of [
    ['inventory.entry', { ...op, id: uuid() }],
    ['inventory.adjust', { id: uuid(), itemId: c.meloxicam.id, quantityMilli: 1000, direction: 'out', reason: 'lost' }],
    ['inventory.void', { id: uuid(), operationId: op.id, reason: 'x' }],
  ]) {
    const response = c.call(name, args);
    assert.deepEqual([response.ok, response.message], [false, FORBIDDEN], name);
  }
  assertStock(c, c.meloxicam.id, 5000);
});

test('los movimientos no se cambian ni se borran y ningún lote queda negativo, ni desde SQL (RD-27)', async (t) => {
  const c = await withProducts(t);
  ok(entry(c, c.meloxicam.id, 5000, '2027-01-01'));
  assert.throws(() => c.db.prepare('UPDATE inventory_movements SET qty_milli = 1').run(), /no se pueden cambiar/);
  assert.throws(() => c.db.prepare('DELETE FROM inventory_movements').run(), /no se pueden borrar/);
  assert.throws(() => c.db.prepare("UPDATE inventory_operations SET note = 'x'").run(), /no se pueden cambiar/);
  assert.throws(() => c.db.prepare('DELETE FROM inventory_operations').run(), /no se pueden borrar/);
  const op = c.db.prepare('SELECT id FROM inventory_operations').pluck().get();
  const lot = c.db.prepare('SELECT id FROM lots').pluck().get();
  const insert = c.db.prepare(
    'INSERT INTO inventory_movements (operation_id, item_id, lot_id, qty_milli, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  assert.throws(() => insert.run(op, c.meloxicam.id, lot, -6000, 'x'), /negativa/);
  assert.throws(() => insert.run(op, c.concentrado.id, lot, 1000, 'x'), /no es del producto/);
  assertStock(c, c.meloxicam.id, 5000);
});

test('con movimientos, la unidad del producto y la equivalencia de sus unidades de venta no cambian', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  const values = {
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: c.alimento.id,
    unitId: c.libra.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  };
  assert.equal(ok(c.call('products.get', { id })).hasMovements, false);
  ok(entry(c, id, 1000, null));
  assert.equal(ok(c.call('products.get', { id })).hasMovements, true);
  fails(
    c.call('products.update', { id, ...values, unitId: c.pastilla.id }),
    'unitId',
    'Este producto ya tiene movimientos de inventario contados en libras. La unidad no se puede cambiar: dejar libra o crear otro producto con la unidad nueva.',
  );
  // Lo demás sí se cambia.
  assert.equal(ok(c.call('products.update', { id, ...values, priceCents: 250 })).priceCents, 250);
  const saco = ok(c.call('saleUnits.create', { itemId: id, name: 'Saco', factorMilli: 100000, priceCents: 95000 })).saleUnits[0];
  fails(c.call('saleUnits.update', { id: saco.id, name: 'Saco', factorMilli: 50000, priceCents: 95000 }), 'factorMilli', FACTOR_LOCKED);
  const renamed = ok(c.call('saleUnits.update', { id: saco.id, name: 'Saco grande', factorMilli: 100000, priceCents: 99000 }));
  assert.deepEqual([renamed.saleUnits[0].name, renamed.saleUnits[0].priceCents], ['Saco grande', 99000]);
  // Un producto sin movimientos sigue cambiando su unidad.
  ok(c.call('products.update', { id: c.meloxicam.id, ...values, code: 'MED-001', unitId: c.libra.id }));
});

test('la auditoría guarda cada entrada, ajuste y anulación con su motivo (RD-33)', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  const saco = ok(c.call('saleUnits.create', { itemId: id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }))
    .saleUnits[0];
  const first = { id: uuid(), itemId: id, quantityMilli: 2000, saleUnitId: saco.id, unitCostCents: 80000, expiresOn: null };
  ok(c.call('inventory.entry', first));
  ok(adjust(c, id, 7500, { reason: 'damaged', note: 'Se mojó un saco' }));
  ok(
    c.call('inventory.adjust', {
      id: uuid(),
      itemId: c.meloxicam.id,
      direction: 'in',
      reason: 'count',
      quantityMilli: 2000,
      expiresOn: '2027-01-05',
    }),
  );
  ok(entry(c, c.meloxicam.id, 3000, '2027-01-05', { unitCostCents: 150 }));
  const rows = c.db
    .prepare(
      "SELECT a.*, i.name AS item FROM audit_log a JOIN items i ON i.id = CAST(a.entity_id AS INTEGER) WHERE action LIKE 'inventory_%'",
    )
    .all();
  assert.deepEqual(
    rows.map((r) => [r.action, r.user_id, r.item]),
    [
      ['inventory_entry', c.user.id, 'Concentrado para cerdo'],
      ['inventory_adjustment', c.user.id, 'Concentrado para cerdo'],
      ['inventory_adjustment', c.user.id, 'Meloxicam 15 mg'],
      ['inventory_entry', c.user.id, 'Meloxicam 15 mg'],
    ],
  );
  c.sessions.logout();
  await loginReady(c.sessions, 'administrador');
  const kardex = ok(c.call('inventory.kardex', { itemId: c.meloxicam.id }));
  ok(c.call('inventory.void', { id: uuid(), operationId: kardex.rows[0].id, reason: 'Factura de otra sucursal' }));
  const audit = ok(c.call('audit.list', {})).rows.filter((r) => r.action.startsWith('inventory_'));
  assert.deepEqual(
    audit.map((r) => [r.actionLabel, auditDetail(r)]),
    [
      [
        'Anulación en el inventario',
        'Producto: Meloxicam 15 mg. Operación anulada: Entrada de mercadería del 2026-11-15 09:00. Cantidad: -3 pastillas. Lotes: 2027-01-05: -3 pastillas. Motivo de la anulación: Factura de otra sucursal. Existencia: de 5 pastillas a 2 pastillas',
      ],
      [
        'Entrada de mercadería',
        'Producto: Meloxicam 15 mg. Cantidad: 3 pastillas. Costo: L 1.50 por pastilla. Vencimiento del lote: 2027-01-05. Existencia: de 2 pastillas a 5 pastillas',
      ],
      [
        'Ajuste de inventario',
        'Producto: Meloxicam 15 mg. Motivo: Conteo. Cantidad: 2 pastillas. Lotes: 2027-01-05: 2 pastillas. Existencia: de 0 pastillas a 2 pastillas',
      ],
      [
        'Ajuste de inventario',
        'Producto: Concentrado para cerdo. Motivo: Dañado. Cantidad: -7.5 libras. Lotes: sin vencimiento: -7.5 libras. Nota: Se mojó un saco. Existencia: de 200 libras a 192.5 libras',
      ],
      [
        'Entrada de mercadería',
        'Producto: Concentrado para cerdo. Cantidad: 200 libras. Se registró como: 2 × Saco de 100 libras. Costo: L 800.00 por saco de 100 libras. Vencimiento del lote: Sin vencimiento. Existencia: de 0 libras a 200 libras',
      ],
    ],
  );
});

test('el historial de un producto trae el saldo después de cada operación, las anulaciones y la paginación', async (t) => {
  const clock = fakeClock();
  const c = await withProducts(t, { clock });
  const id = c.meloxicam.id;
  const ops = [];
  for (let i = 1; i <= 30; i += 1) {
    const op = { id: uuid(), itemId: id, quantityMilli: 1000, unitCostCents: 100, expiresOn: '2027-01-01' };
    ok(c.call('inventory.entry', op));
    ops.push(op.id);
    clock.advance(1);
  }
  ok(c.call('inventory.void', { id: uuid(), operationId: ops[0], reason: 'Duplicada' }));
  const page1 = ok(c.call('inventory.kardex', { itemId: id, pageSize: 10 }));
  assert.deepEqual([page1.total, page1.rows.length, page1.page], [31, 10, 1]);
  assert.deepEqual([page1.rows[0].kind, page1.rows[0].balanceMilli, page1.rows[0].voidReason], ['void', 29000, null]);
  assert.deepEqual([page1.rows[1].balanceMilli, page1.rows[1].voidable], [30000, true]);
  const last = ok(c.call('inventory.kardex', { itemId: id, pageSize: 10, page: 99 }));
  assert.equal(last.page, 4);
  const voided = last.rows.at(-1);
  assert.deepEqual(
    [voided.id, voided.voided, voided.voidable, voided.voidReason, voided.balanceMilli],
    [ops[0], true, false, 'Duplicada', 1000],
  );
  assert.deepEqual(voided.lots, [{ expiresOn: '2027-01-01', qtyMilli: 1000 }]);
});

// La alerta amarilla es de 90 días y la roja de 30 al instalar.
test('alertas en los bordes: 91, 90, 31, 30, 0 y -1 días, con la fecha de Honduras alrededor de medianoche', async (t) => {
  // 2026-11-16 05:59 UTC todavía es 2026-11-15 en Honduras (UTC-6).
  const clock = fakeClock('2026-11-16T05:59:00.000Z');
  const c = await withProducts(t, { clock });
  const days = { 91: '2027-02-14', 90: '2027-02-13', 31: '2026-12-16', 30: '2026-12-15', 0: '2026-11-15' };
  const ids = {};
  for (const [n, date] of Object.entries(days)) {
    ids[n] = c.product({ code: `D${n}`, name: `Vence en ${n}` }).id;
    ok(entry(c, ids[n], 1000, date));
  }
  // Vencido hace un día: un conteo puede sumar a un lote vencido.
  ids[-1] = c.product({ code: 'D-1', name: 'Vencido ayer' }).id;
  ok(
    c.call('inventory.adjust', {
      id: uuid(),
      itemId: ids[-1],
      direction: 'in',
      reason: 'count',
      quantityMilli: 1000,
      expiresOn: '2026-11-14',
    }),
  );
  const status = () =>
    Object.fromEntries(
      Object.entries(ids).map(([n, id]) => {
        const item = ok(c.call('inventory.get', { id }));
        return [n, [item.expiryStatus, item.daysLeft]];
      }),
    );
  assert.deepEqual(status(), {
    0: ['red', 0],
    30: ['red', 30],
    31: ['yellow', 31],
    90: ['yellow', 90],
    91: ['ok', 91],
    '-1': ['expired', -1],
  });
  const filter = (alert) =>
    ok(c.call('inventory.list', { alert }))
      .rows.map((r) => r.code)
      .join(' ');
  assert.equal(filter('expired'), 'D-1');
  // Con un filtro de vencimiento, primero el que vence antes.
  assert.equal(filter('red'), 'D0 D30');
  assert.equal(filter('yellow'), 'D31 D90');
  // Los dos productos sin existencia están agotados aunque falte la cantidad mínima.
  assert.equal(filter('any'), 'D-1 D0 D30 D31 D90 ALI-001 MED-001');
  assert.equal(filter('low'), 'ALI-001 MED-001');
  assert.deepEqual(ok(c.call('inventory.summary', {})), {
    expired: 1,
    red: 2,
    yellow: 2,
    low: 2,
    attention: 7,
    settings: { warningDays: 90, urgentDays: 30, minQuantityMilli: null },
  });
  // Un minuto después ya es 2026-11-16 en Honduras: todo corre un día.
  clock.advance(1);
  assert.deepEqual(status(), {
    0: ['expired', -1],
    30: ['red', 29],
    31: ['red', 30],
    90: ['yellow', 89],
    91: ['yellow', 90],
    '-1': ['expired', -2],
  });
});

test('por acabarse usa la cantidad mínima general de la sucursal, con decimales', async (t) => {
  const c = await withProducts(t, { username: 'administrador' });
  ok(entry(c, c.concentrado.id, 2500, null));
  ok(entry(c, c.meloxicam.id, 3000, '2028-01-01'));
  const third = c.product({ code: 'MED-002', name: 'Sin existencia' });
  // Sin cantidad mínima, solo lo agotado está por acabarse.
  assert.deepEqual(
    ok(c.call('inventory.list', { alert: 'low' })).rows.map((r) => r.code),
    ['MED-002'],
  );
  const settings = ok(c.call('settings.branch'));
  ok(c.call('settings.update', { ...settings, minQuantityMilli: 2500 }));
  const low = ok(c.call('inventory.list', { alert: 'low' }));
  assert.deepEqual(
    low.rows.map((r) => [r.code, r.stockMilli, r.low]),
    [
      ['ALI-001', 2500, true],
      ['MED-002', 0, true],
    ],
  );
  assert.equal(low.settings.minQuantityMilli, 2500);
  ok(adjust(c, c.meloxicam.id, 1000));
  assert.equal(ok(c.call('inventory.summary', {})).low, 3);
  // Un producto que vence pronto y está por acabarse cuenta en las dos alertas, y una sola vez en attention.
  ok(entry(c, third.id, 1000, '2026-12-01'));
  const summary = ok(c.call('inventory.summary', {}));
  assert.deepEqual([summary.red, summary.low, summary.attention], [1, 3, 3]);
  // Un producto desactivado no cuenta en Inicio.
  ok(c.call('products.setActive', { id: third.id, active: false }));
  assert.equal(ok(c.call('inventory.summary', {})).low, 2);
  assert.equal(ok(c.call('inventory.list', { alert: 'any', status: 'all' })).total, 3);
});

test('la lista de inventario busca, filtra por categoría y estado, y pagina', async (t) => {
  const c = await withProducts(t);
  ok(entry(c, c.meloxicam.id, 3000, '2028-01-01'));
  const list = (args) => ok(c.call('inventory.list', args));
  assert.deepEqual(
    list({}).rows.map((r) => [r.name, r.stockMilli, r.unitName, r.categoryName]),
    [
      ['Concentrado para cerdo', 0, 'libra', 'Alimento'],
      ['Meloxicam 15 mg', 3000, 'pastilla', 'Medicinas'],
    ],
  );
  assert.equal(list({ search: 'meloxi' }).total, 1);
  assert.equal(list({ search: 'ali-0' }).total, 1);
  assert.equal(list({ categoryId: c.alimento.id }).rows[0].code, 'ALI-001');
  fails(c.call('inventory.list', { categoryId: 'x' }), 'categoryId', 'Seleccionar una categoría de la lista.');
  ok(c.call('products.setActive', { id: c.meloxicam.id, active: false }));
  assert.equal(list({}).total, 1);
  assert.equal(list({ status: 'inactive' }).rows[0].stockMilli, 3000);
  for (let i = 0; i < 30; i += 1) c.product({ code: `X${i}`, name: `Producto ${String(i).padStart(2, '0')}` });
  const page = list({ pageSize: 10, page: 4 });
  assert.deepEqual([page.total, page.page, page.rows.length], [31, 4, 1]);
  assert.equal(list({ alert: 'otra' }).total, 31);
});

test('la existencia de 500 productos con 200,000 movimientos sale en milisegundos (plan, sección 2)', async (t) => {
  const c = await withProducts(t);
  const at = new Date().toISOString();
  const userId = c.user.id;
  c.db.transaction(() => {
    const item = c.db.prepare(
      `INSERT INTO items (kind, code, code_key, name, name_key, category_id, unit_id, allows_fraction, tracks_expiry, cost_cents,
         price_cents, created_at, updated_at) VALUES ('product', ?, ?, ?, ?, ?, ?, 0, 1, 1, 2, ?, ?)`,
    );
    const lot = c.db.prepare(
      'INSERT INTO lots (item_id, expires_on, unit_cost_cents, cost_factor_milli, created_at) VALUES (?, ?, 1, 1000, ?)',
    );
    const op = c.db.prepare(
      "INSERT INTO inventory_operations (id, item_id, kind, reason, user_id, created_at) VALUES (?, ?, 'adjustment', 'count', ?, ?)",
    );
    const move = c.db.prepare(
      'INSERT INTO inventory_movements (operation_id, item_id, lot_id, qty_milli, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (let p = 0; p < 500; p += 1) {
      const id = Number(
        item.run(`P${p}`, `p${p}`, `Producto ${p}`, `producto ${p}`, c.medicinas.id, c.pastilla.id, at, at).lastInsertRowid,
      );
      const lots = [0, 1, 2, 3].map((l) => Number(lot.run(id, `2027-0${l + 1}-01`, at).lastInsertRowid));
      for (let m = 0; m < 400; m += 1) {
        const opId = uuid();
        op.run(opId, id, userId, at);
        move.run(opId, id, lots[Math.floor(m / 2) % 4], m % 2 === 0 ? 3000 : -1000, at);
      }
    }
  })();
  for (const args of [{}, { alert: 'any' }, { alert: 'yellow', search: 'producto 4' }, { page: 20 }]) {
    const start = performance.now();
    const result = ok(c.call('inventory.list', args));
    const ms = performance.now() - start;
    assert.ok(ms < 500, `${JSON.stringify(args)}: ${ms.toFixed(1)} ms`);
    assert.ok(result.total > 0);
  }
  const start = performance.now();
  ok(c.call('inventory.summary', {}));
  ok(c.call('inventory.get', { id: 10 }));
  ok(c.call('inventory.kardex', { itemId: 10 }));
  assert.ok(performance.now() - start < 500);
  assert.equal(ok(c.call('inventory.get', { id: 10 })).stockMilli, 400_000);
});

test('cada entrada es un lote con su costo; un conteo suma al lote elegido o a uno nuevo con el costo del producto', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  const saco = ok(c.call('saleUnits.create', { itemId: id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }))
    .saleUnits[0];
  ok(entry(c, id, 1000, null, { saleUnitId: saco.id, unitCostCents: 80000 }));
  ok(entry(c, id, 10000, null, { unitCostCents: 850 }));
  const lots = () =>
    c.db.prepare('SELECT expires_on, unit_cost_cents, cost_factor_milli FROM lots WHERE item_id = ? ORDER BY id').raw().all(id);
  // Lo que vale cada lote: existencia × costo / equivalencia. 100 libras a L 800.00 el saco y 10 libras a L 8.50.
  assert.deepEqual(lots(), [
    [null, 80000, 100000],
    [null, 850, 1000],
  ]);
  // El costo del producto no cambia con una entrada.
  assert.equal(ok(c.call('products.get', { id })).costCents, 100);
  const item = ok(c.call('inventory.get', { id }));
  ok(adjust(c, id, 500, { direction: 'in', reason: 'count', lotId: item.lots[1].id }));
  ok(adjust(c, id, 2500, { direction: 'in', reason: 'count' }));
  assert.deepEqual(lots().at(-1), [null, 100, 1000]);
  assert.equal(lots().length, 3);
  // A igual vencimiento sale primero el lote más antiguo.
  ok(adjust(c, id, 100500, { reason: 'lost' }));
  assert.deepEqual(lotsOf(assertStock(c, id, 12500)), [
    [null, 10000],
    [null, 2500],
  ]);
  fails(
    adjust(c, id, 1000, { direction: 'in', reason: 'count', lotId: ok(c.call('inventory.get', { id })).lots[0].id - 1 }),
    'lotId',
    'Seleccionar el lote de la lista.',
  );
});

test('un ajuste Vencido sin lote elegido sale solo de los lotes vencidos', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  ok(entry(c, id, 5000, '2027-01-01'));
  fails(
    adjust(c, id, 1000, { reason: 'expired' }),
    'quantityMilli',
    'Este producto no tiene lotes vencidos. Elegir el lote de donde sale o cambiar el motivo.',
  );
  ok(adjust(c, id, 2000, { direction: 'in', reason: 'count', expiresOn: '2026-10-01' }));
  ok(adjust(c, id, 1000, { direction: 'in', reason: 'count', expiresOn: '2026-11-14' }));
  fails(
    adjust(c, id, 4000, { reason: 'expired' }),
    'quantityMilli',
    'Los lotes vencidos solo tienen 3 pastillas. Escribir esa cantidad o menos, o elegir el lote.',
  );
  // Un lote elegido con el motivo Vencido tiene que estar vencido.
  const vigente = ok(c.call('inventory.get', { id })).lots.find((l) => l.expiresOn === '2027-01-01');
  fails(adjust(c, id, 1000, { reason: 'expired', lotId: vigente.id }), 'lotId', NOT_EXPIRED_LOT);
  ok(adjust(c, id, 2500 - 500, { reason: 'expired' }));
  assert.deepEqual(lotsOf(assertStock(c, id, 6000)), [
    ['2026-11-14', 1000],
    ['2027-01-01', 5000],
  ]);
});

test('un producto desactivado no suma existencia, pero sí se le resta', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  ok(entry(c, id, 5000, '2027-01-01'));
  ok(c.call('products.setActive', { id, active: false }));
  fails(
    adjust(c, id, 1000, { direction: 'in', reason: 'count', expiresOn: '2027-01-01' }),
    'direction',
    'El producto está desactivado. Activarlo en Productos antes de sumar existencia.',
  );
  ok(adjust(c, id, 1000));
  assertStock(c, id, 4000);
});

test('la existencia no pasa del máximo de una cantidad', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  ok(entry(c, id, MAX_QUANTITY_MILLI - 1000, null));
  fails(entry(c, id, 1500, null), 'quantityMilli', 'La existencia pasaría del máximo. Caben 1 libra más: escribir esa cantidad o menos.');
  fails(
    adjust(c, id, 1500, { direction: 'in', reason: 'count' }),
    'quantityMilli',
    'La existencia pasaría del máximo. Caben 1 libra más: escribir esa cantidad o menos.',
  );
  const out = { id: uuid(), itemId: id, quantityMilli: 2000, direction: 'out', reason: 'count' };
  ok(c.call('inventory.adjust', out));
  ok(entry(c, id, 2000, null));
  fails(
    c.call('inventory.void', { id: uuid(), operationId: out.id, reason: 'Error' }),
    null,
    'No se puede anular: la existencia pasaría del máximo.',
  );
  assertStock(c, id, MAX_QUANTITY_MILLI - 1000);
});

test('con existencia, la fracción y el vencimiento del producto no cambian si dejarían lotes imposibles', async (t) => {
  const c = await withProducts(t);
  const id = c.concentrado.id;
  const values = {
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: c.alimento.id,
    unitId: c.libra.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  };
  ok(entry(c, id, 2500, null));
  fails(c.call('products.update', { id, ...values, allowsFraction: false }), 'allowsFraction', FRACTION_STOCK);
  fails(c.call('products.update', { id, ...values, tracksExpiry: true }), 'tracksExpiry', EXPIRY_STOCK);
  ok(adjust(c, id, 500, { reason: 'count' }));
  assert.equal(ok(c.call('products.update', { id, ...values, allowsFraction: false })).allowsFraction, false);
  ok(adjust(c, id, 2000, { reason: 'count' }));
  assert.equal(ok(c.call('products.update', { id, ...values, allowsFraction: false, tracksExpiry: true })).tracksExpiry, true);
  // Con movimientos, una unidad de venta con decimales ya no se cambia: el aviso dice que se desactive.
  const meloxicam = {
    ...values,
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: c.medicinas.id,
    unitId: c.pastilla.id,
    tracksExpiry: true,
  };
  ok(c.call('products.update', { id: c.meloxicam.id, ...meloxicam }));
  ok(c.call('saleUnits.create', { itemId: c.meloxicam.id, name: 'Media tira', factorMilli: 5500, priceCents: 900 }));
  ok(entry(c, c.meloxicam.id, 1000, '2027-01-01'));
  fails(
    c.call('products.update', { id: c.meloxicam.id, ...meloxicam, allowsFraction: false }),
    'allowsFraction',
    'La unidad de venta Media tira equivale a una cantidad con decimales. Desactivarla antes de quitar la fracción.',
  );
});

test('un reintento con el mismo id pero otra cantidad, otro costo u otro motivo se rechaza (RD-30)', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  const args = { id: uuid(), itemId: id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  ok(c.call('inventory.entry', args));
  fails(c.call('inventory.entry', { ...args, quantityMilli: 6000 }), null, OPERATION_REPEATED);
  fails(c.call('inventory.entry', { ...args, unitCostCents: 90 }), null, OPERATION_REPEATED);
  const adj = { id: uuid(), itemId: id, quantityMilli: 1000, direction: 'out', reason: 'lost' };
  ok(c.call('inventory.adjust', adj));
  fails(c.call('inventory.adjust', { ...adj, reason: 'damaged' }), null, OPERATION_REPEATED);
  fails(c.call('inventory.adjust', { ...adj, quantityMilli: 2000 }), null, OPERATION_REPEATED);
  fails(c.call('inventory.adjust', { ...adj, direction: 'in', reason: 'count' }), null, OPERATION_REPEATED);
  assertStock(c, id, 4000);
});

test('el historial marca como no anulable lo que ya salió de su lote, y el aviso dice cuánto queda', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  const first = { id: uuid(), itemId: id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  ok(c.call('inventory.entry', first));
  const counted = { id: uuid(), itemId: id, quantityMilli: 2000, direction: 'in', reason: 'count', expiresOn: '2026-12-01' };
  ok(c.call('inventory.adjust', counted));
  // Salen 2 del lote de diciembre (el conteo) y 4 del de enero.
  ok(adjust(c, id, 6000));
  const voidable = () => Object.fromEntries(ok(c.call('inventory.kardex', { itemId: id })).rows.map((r) => [r.id, r.voidable]));
  const flags = voidable();
  assert.deepEqual([flags[first.id], flags[counted.id]], [false, false]);
  fails(
    c.call('inventory.void', { id: uuid(), operationId: first.id, reason: 'Error' }),
    null,
    'No se puede anular: del lote que vence el 2027-01-01 ya salió parte de lo que entró y solo queda 1 pastilla. Para corregir, hacer un ajuste.',
  );
  fails(
    c.call('inventory.void', { id: uuid(), operationId: counted.id, reason: 'Error' }),
    null,
    'No se puede anular: todo lo que entró al lote que vence el 2026-12-01 ya salió. Para corregir, hacer un ajuste.',
  );
  ok(entry(c, c.concentrado.id, 2500, null));
  ok(adjust(c, c.concentrado.id, 1000));
  const op = ok(c.call('inventory.kardex', { itemId: c.concentrado.id })).rows.at(-1).id;
  assert.match(
    c.call('inventory.void', { id: uuid(), operationId: op, reason: 'x' }).message,
    /del lote sin vencimiento .* quedan 1.5 libras/,
  );
});

test('el historial ordena las operaciones de la misma hora en el orden en que se registraron', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  ok(entry(c, id, 5000, '2027-01-01'));
  ok(adjust(c, id, 1000));
  ok(entry(c, id, 3000, '2027-02-01'));
  ok(adjust(c, id, 2000));
  const rows = ok(c.call('inventory.kardex', { itemId: id })).rows;
  assert.equal(new Set(rows.map((r) => r.createdAt)).size, 1);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.qtyMilli, r.balanceMilli]),
    [
      ['adjustment', -2000, 5000],
      ['entry', 3000, 7000],
      ['adjustment', -1000, 4000],
      ['entry', 5000, 5000],
    ],
  );
});

test('si la auditoría falla, la operación no deja nada a medias (RD-29)', async (t) => {
  const c = await withProducts(t);
  const id = c.meloxicam.id;
  c.db.exec(
    "CREATE TEMP TRIGGER audit_fails BEFORE INSERT ON audit_log WHEN NEW.action LIKE 'inventory_%' BEGIN SELECT RAISE(ABORT, 'falla de prueba'); END",
  );
  const count = () =>
    c.db
      .prepare(
        'SELECT (SELECT count(*) FROM lots) + (SELECT count(*) FROM inventory_operations) + (SELECT count(*) FROM inventory_movements)',
      )
      .pluck()
      .get();
  assert.equal(entry(c, id, 5000, '2027-01-01').ok, false);
  assert.equal(count(), 0);
  c.db.exec('DROP TRIGGER audit_fails');
  ok(entry(c, id, 5000, '2027-01-01'));
  const before = count();
  c.db.exec(
    "CREATE TEMP TRIGGER audit_fails BEFORE INSERT ON audit_log WHEN NEW.action LIKE 'inventory_%' BEGIN SELECT RAISE(ABORT, 'falla de prueba'); END",
  );
  assert.equal(adjust(c, id, 2000, { direction: 'in', reason: 'count', expiresOn: '2027-03-01' }).ok, false);
  assert.equal(adjust(c, id, 2000).ok, false);
  assert.equal(count(), before);
  assertStock(c, id, 5000);
});

test('la auditoría guarda el id de cada operación y el de la operación anulada', async (t) => {
  const c = await withProducts(t);
  const op = { id: uuid(), itemId: c.meloxicam.id, quantityMilli: 5000, unitCostCents: 100, expiresOn: '2027-01-01' };
  ok(c.call('inventory.entry', op));
  const voidId = uuid();
  ok(c.call('inventory.void', { id: voidId, operationId: op.id, reason: 'Error' }));
  const after = c.db
    .prepare("SELECT after_value FROM audit_log WHERE action LIKE 'inventory_%' ORDER BY id")
    .pluck()
    .all()
    .map((v) => JSON.parse(v));
  assert.deepEqual(
    after.map((a) => [a.operationId, a.voidsOperationId, a.stockMilli]),
    [
      [op.id, undefined, 5000],
      [voidId, op.id, 0],
    ],
  );
});

test('lotes inmutables y operaciones de venta con su referencia, también desde SQL', async (t) => {
  const c = await withProducts(t);
  ok(entry(c, c.meloxicam.id, 5000, '2027-01-01'));
  assert.throws(() => c.db.prepare("UPDATE lots SET expires_on = '2030-01-01'").run(), /Los lotes no se pueden cambiar/);
  assert.throws(() => c.db.prepare('DELETE FROM lots').run(), /Los lotes no se pueden borrar/);
  const insert = c.db.prepare(
    'INSERT INTO inventory_operations (id, item_id, kind, reference_id, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  assert.throws(() => insert.run(uuid(), c.meloxicam.id, 'sale', null, c.user.id, 'x'), /CHECK constraint/);
  assert.throws(() => insert.run(uuid(), c.meloxicam.id, 'initial', 'linea-1', c.user.id, 'x'), /CHECK constraint/);
  insert.run(uuid(), c.meloxicam.id, 'sale', 'linea-1', c.user.id, 'x');
});

test('alertas con los días que se eligieron en Configuración', async (t) => {
  const c = await withProducts(t, { username: 'administrador' });
  for (const [code, date] of [
    ['A3', '2026-11-18'],
    ['A4', '2026-11-19'],
    ['A10', '2026-11-25'],
    ['A11', '2026-11-26'],
  ]) {
    ok(entry(c, c.product({ code, name: `Vence ${code}` }).id, 1000, date));
  }
  const settings = ok(c.call('settings.branch'));
  ok(c.call('settings.update', { ...settings, expiryWarningDays: 10, expiryUrgentDays: 3 }));
  const filter = (alert) =>
    ok(c.call('inventory.list', { alert }))
      .rows.map((r) => r.code)
      .join(' ');
  assert.equal(filter('red'), 'A3');
  assert.equal(filter('yellow'), 'A4 A10');
  const summary = ok(c.call('inventory.summary', {}));
  assert.deepEqual([summary.red, summary.yellow, summary.settings.warningDays], [1, 2, 10]);
  assert.equal(ok(c.call('inventory.list', {})).settings.urgentDays, 3);
});

test('la existencia por producto se calcula con el índice de lotes, sin leer la tabla de movimientos', async (t) => {
  const c = await withProducts(t);
  const plan = c.db
    .prepare('EXPLAIN QUERY PLAN SELECT lot_id, sum(qty_milli) FROM inventory_movements GROUP BY lot_id')
    .all()
    .map((r) => r.detail)
    .join(' | ');
  assert.match(plan, /USING COVERING INDEX inventory_movements_lot_qty/);
});

test('una entrada de varios productos se guarda toda junta o nada, con el aviso en la línea y el campo (RD-29)', async (t) => {
  const c = await withProducts(t);
  const line = (itemId, quantityMilli, expiresOn, extra = {}) => ({
    id: uuid(),
    itemId,
    quantityMilli,
    unitCostCents: 100,
    expiresOn,
    ...extra,
  });
  fails(c.call('inventory.entries', { lines: [] }), null, 'Agregar al menos un producto a la entrada.');
  fails(
    c.call('inventory.entries', { lines: Array.from({ length: 21 }, () => line(c.meloxicam.id, 1000, '2027-01-01')) }),
    null,
    'Una entrada admite hasta 20 productos. Guardar estos y registrar el resto en otra.',
  );
  fails(
    c.call('inventory.entries', { lines: [line(c.concentrado.id, 2500, null), line(c.meloxicam.id, 1000, '')] }),
    'lines.1.expiresOn',
    'Este producto lleva vencimiento: ingresar la fecha del lote.',
  );
  fails(
    c.call('inventory.entries', { lines: [line(999, 1000, null)] }),
    'lines.0.itemId',
    'No se encontró el producto. Volver a la lista de inventario.',
  );
  assertStock(c, c.concentrado.id, 0);
  const lines = [line(c.concentrado.id, 2500, null), line(c.meloxicam.id, 1000, '2027-01-01'), line(c.meloxicam.id, 2000, '2027-01-01')];
  const saved = ok(c.call('inventory.entries', { lines }));
  assert.equal(saved.length, 3);
  assertStock(c, c.concentrado.id, 2500);
  assert.equal(assertStock(c, c.meloxicam.id, 3000).lots.length, 2);
  // Reintentar la misma entrada no duplica nada.
  assert.deepEqual(
    ok(c.call('inventory.entries', { lines })).map((r) => r.duplicate),
    [true, true, true],
  );
  assertStock(c, c.meloxicam.id, 3000);
});
