import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, openCashToday, PASSWORDS, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';
import {
  ALREADY_VOIDED,
  LINE_ROUNDS_TO_ZERO,
  NOTHING_TO_RETURN,
  SALE_CHANGED,
  SALE_LINES_MAX,
  SALE_REPEATED,
  SALE_TOO_LARGE,
  VOID_WITH_RETURNS,
} from '../../src/renderer/js/shared/sales.js';
import { MAX_QUANTITY_MILLI, QUANTITY_TOO_LARGE } from '../../src/renderer/js/shared/quantity.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const fails = (response, field, message) => {
  assert.equal(response.ok, false);
  assert.deepEqual([response.field, response.message], [field, message]);
};
const uuid = () => crypto.randomUUID();

// Cierra la caja del día anterior, que sigue abierta, y abre la de hoy.
function newCashDay(c) {
  const { session } = ok(c.call('cash.status'));
  ok(c.call('cash.close', { id: uuid(), countedCashCents: session.summary.expectedCashCents }));
  openCashToday(c.api);
}

// Hoy en Honduras es 2026-11-15 (el reloj de prueba empieza a las 09:00 de allá).
async function shop(t, { username = 'cajero' } = {}) {
  const ctx = await preparedDb(t);
  const { user, password } = await loginReady(ctx.sessions, username);
  openCashToday(ctx.api);
  const call = (name, args) => ctx.api.call(name, args);
  const medicinas = ok(call('categories.create', { name: 'Medicinas' }));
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
        priceCents: 250,
        ...args,
      }),
    );
  const meloxicam = product({ code: 'MED-001', name: 'Meloxicam 15 mg' });
  const concentrado = product({
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    unitId: libra.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 800,
    priceCents: 1050,
  });
  const saco = ok(call('saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }))
    .saleUnits[0];
  const consulta = ok(call('services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 }));
  const entry = (itemId, quantityMilli, expiresOn, unitCostCents = 100) =>
    ok(call('inventory.entry', { id: uuid(), itemId, quantityMilli, unitCostCents, expiresOn }));
  // Tras adelantar el reloj la sesión se cierra por inactividad: se vuelve a entrar.
  const relogin = () => ctx.sessions.login({ username, password });
  return { ...ctx, user, call, relogin, product, meloxicam, concentrado, saco, consulta, entry };
}

const line = (item, quantityMilli, extra = {}) => ({
  itemId: item.id,
  saleUnitId: null,
  quantityMilli,
  priceCents: item.priceCents,
  discount: null,
  ...extra,
});

const sell = (c, lines, extra = {}) => {
  const total = extra.expectedTotal;
  delete extra.expectedTotal;
  return c.call('sales.create', {
    id: uuid(),
    lines,
    totalDiscount: null,
    payments: total === undefined ? [] : [{ method: 'cash', amountCents: total }],
    cashReceivedCents: null,
    ...extra,
  });
};

const stockOf = (c, itemId) => ok(c.call('inventory.get', { id: itemId }));
const lotStocks = (item) => item.lots.map((l) => [l.expiresOn, l.stockMilli]);

test('venta con producto en dos lotes, fracción por saco y servicio con precio cambiado, cobrada con pago mixto', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 3000, '2026-12-01', 90);
  c.entry(c.meloxicam.id, 10000, '2027-05-01', 120);
  c.entry(c.concentrado.id, 300000, null, 800);
  // 4 pastillas a L 2.50, 1.5 sacos a L 950 y una consulta cobrada a L 250 en lugar de L 300.
  const sale = ok(
    c.call('sales.create', {
      id: uuid(),
      lines: [
        line(c.meloxicam, 4000),
        line(c.concentrado, 1500, { saleUnitId: c.saco.id, priceCents: 95000 }),
        line(c.consulta, 1000, { priceCents: 25000 }),
      ],
      totalDiscount: null,
      payments: [
        { method: 'card', amountCents: 100000 },
        { method: 'cash', amountCents: 68500 },
      ],
      cashReceivedCents: 70000,
    }),
  ).sale;
  assert.equal(sale.code, 'P-000001');
  assert.equal(sale.totalCents, 1000 + 142500 + 25000);
  assert.equal(sale.changeCents, 1500);
  assert.deepEqual(
    sale.payments.map((p) => [p.method, p.amountCents]),
    [
      ['cash', 68500],
      ['card', 100000],
    ],
  );
  assert.equal(sale.status, 'active');
  // FEFO: las 4 pastillas salen 3 del lote de diciembre y 1 del de mayo.
  assert.deepEqual(lotStocks(stockOf(c, c.meloxicam.id)), [['2027-05-01', 9000]]);
  assert.equal(stockOf(c, c.concentrado.id).stockMilli, 150000);
  const lines = c.db.prepare('SELECT item_name, base_qty_milli, cost_cents, suggested_price_cents FROM sale_lines ORDER BY position').all();
  assert.deepEqual(lines, [
    { item_name: 'Meloxicam 15 mg', base_qty_milli: 4000, cost_cents: 3 * 90 + 120, suggested_price_cents: null },
    // A L 8.00 la libra, 150 libras cuestan L 1,200.
    { item_name: 'Concentrado para cerdo', base_qty_milli: 150000, cost_cents: 120000, suggested_price_cents: null },
    { item_name: 'Consulta', base_qty_milli: 1000, cost_cents: null, suggested_price_cents: 30000 },
  ]);
  const audit = c.db.prepare("SELECT * FROM audit_log WHERE action = 'sale_price_changed'").all();
  assert.equal(audit.length, 1);
  const detail = auditDetail({ action: 'sale_price_changed', entity: 'service', after: JSON.parse(audit[0].after_value) });
  assert.equal(detail, 'Venta: P-000001. Precio sugerido: L 300.00. Precio cobrado: L 250.00');
  // El historial del producto muestra la venta.
  const kardex = ok(c.call('inventory.kardex', { itemId: c.meloxicam.id }));
  assert.deepEqual(
    kardex.rows.map((r) => [r.kind, r.qtyMilli, r.voidable]),
    [
      ['sale', -4000, false],
      // De los dos lotes ya salió algo: sus entradas ya no se anulan.
      ['entry', 10000, false],
      ['entry', 3000, false],
    ],
  );
});

test('descuento sobre el total redondeado al centavo: las partes de las líneas suman exacto', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 50000, '2027-05-01');
  // Tres líneas de L 2.50, L 3.00 (servicio cambiado) y L 3.33 con 7 % al total.
  const lines = [
    line(c.meloxicam, 1000),
    line(c.consulta, 1000, { priceCents: 300 }),
    line(c.consulta, 1000, { priceCents: 333, discount: { kind: 'amount', value: 10 } }),
  ];
  const totalDiscount = { kind: 'percent', value: 700 };
  // Base: 250 + 300 + 323 = 873. 7 % es 61.11, redondeado a 61. Total 812.
  fails(sell(c, lines, { totalDiscount, expectedTotal: 800 }), 'payments', 'Faltan L 0.12 para completar el total.');
  fails(sell(c, lines, { totalDiscount, expectedTotal: 900 }), 'payments', 'Los pagos pasan el total por L 0.88. Revisar los montos.');
  const sale = ok(sell(c, lines, { totalDiscount, expectedTotal: 812 })).sale;
  assert.equal(sale.subtotalCents, 883);
  assert.equal(sale.linesDiscountCents, 10);
  assert.equal(sale.totalDiscountCents, 61);
  assert.equal(sale.totalDiscountRate, 700);
  assert.equal(
    sale.lines.reduce((s, l) => s + l.totalDiscountShareCents, 0),
    61,
  );
  assert.equal(
    sale.lines.reduce((s, l) => s + l.netCents, 0),
    812,
  );
  const audit = c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'sale_discount'").pluck().get();
  assert.equal(
    auditDetail({ action: 'sale_discount', entity: 'sale', after: JSON.parse(audit) }),
    'Venta: P-000001. Descuentos por línea: Consulta L 0.10. Descuento al total: L 0.61 (7 %). Total de la venta: L 8.12',
  );
});

test('los descuentos y las cantidades se revisan en la capa de datos', async (t) => {
  const c = await shop(t);
  fails(
    sell(c, [line(c.consulta, 1000, { discount: { kind: 'amount', value: 30001 } })], { expectedTotal: 0 }),
    'lines.0.discount',
    'El descuento no puede pasar del importe. Escribir un monto menor.',
  );
  fails(
    sell(c, [line(c.consulta, 1000, { discount: { kind: 'percent', value: 10001 } })]),
    'lines.0.discount',
    'El porcentaje tiene que ser 100 o menos.',
  );
  fails(
    sell(c, [line(c.consulta, 1000)], { totalDiscount: { kind: 'amount', value: 30001 } }),
    'totalDiscount',
    'El descuento no puede pasar del total. Escribir un monto menor.',
  );
  fails(
    sell(c, [line(c.meloxicam, 1500)]),
    'lines.0.quantityMilli',
    'Este producto se maneja por unidad: la cantidad tiene que ser entera.',
  );
  fails(sell(c, [line(c.consulta, 0)]), 'lines.0.quantityMilli', 'La cantidad tiene que ser mayor que 0.');
  fails(sell(c, [line(c.consulta, 1000, { priceCents: 0 })]), 'lines.0.priceCents', 'El precio tiene que ser mayor que 0.');
  fails(
    sell(c, [line(c.meloxicam, 1000, { priceCents: 200 })]),
    'lines.0.itemId',
    'El precio de Meloxicam 15 mg cambió. Quitar la línea y volver a agregarla.',
  );
  fails(sell(c, []), null, 'Agregar al menos un producto o servicio a la venta.');
  // Un descuento del 100 % deja la venta en 0: no lleva pagos.
  const free = ok(sell(c, [line(c.consulta, 1000, { discount: { kind: 'percent', value: 10000 } })])).sale;
  assert.equal(free.totalCents, 0);
  assert.deepEqual(free.payments, []);
  assert.equal(c.db.prepare('SELECT count(*) FROM sales').pluck().get(), 1);
});

test('los pagos: métodos repetidos, efectivo recibido que no alcanza y sin efectivo', async (t) => {
  const c = await shop(t);
  const lines = [line(c.consulta, 1000)];
  const pay = (payments, cashReceivedCents = null) => sell(c, lines, { payments, cashReceivedCents });
  fails(
    pay([
      { method: 'cash', amountCents: 10000 },
      { method: 'cash', amountCents: 20000 },
    ]),
    'payments.1.amountCents',
    'Efectivo está dos veces. Juntar los montos en una sola fila.',
  );
  fails(
    pay([{ method: 'cash', amountCents: 30000 }], 20000),
    'cashReceivedCents',
    'El efectivo recibido no alcanza para el monto en efectivo. Revisar lo recibido.',
  );
  fails(pay([{ method: 'card', amountCents: 30000 }], 30000), 'cashReceivedCents', 'El efectivo recibido solo va con un pago en efectivo.');
  fails(pay([{ method: 'transfer', amountCents: 0 }]), 'payments.0.amountCents', 'Ingresar el monto o quitar este método.');
  const sale = ok(pay([{ method: 'transfer', amountCents: 30000 }])).sale;
  assert.equal(sale.changeCents, 0);
  assert.equal(sale.cashReceivedCents, null);
});

test('doble Enter en cobrar: el mismo id crea una sola venta, y con otros datos se rechaza', async (t) => {
  const c = await shop(t);
  const args = {
    id: uuid(),
    lines: [line(c.consulta, 1000)],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 30000 }],
    cashReceivedCents: null,
  };
  const first = ok(c.call('sales.create', args));
  const again = ok(c.call('sales.create', args));
  assert.equal(first.duplicate, false);
  assert.equal(again.duplicate, true);
  assert.equal(again.sale.code, first.sale.code);
  assert.equal(c.db.prepare('SELECT count(*) FROM sales').pluck().get(), 1);
  fails(c.call('sales.create', { ...args, lines: [line(c.consulta, 1000), line(c.consulta, 1000)] }), null, SALE_REPEATED);
  // Las mismas líneas en número pero con otro producto u otra cantidad tampoco son un reintento.
  fails(c.call('sales.create', { ...args, lines: [line(c.consulta, 2000)] }), null, SALE_REPEATED);
  fails(c.call('sales.create', { ...args, lines: [line(c.meloxicam, 1000)] }), null, SALE_REPEATED);
  // La siguiente venta toma el número siguiente.
  assert.equal(ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale.code, 'P-000002');
});

test('venta sin existencia registrada: suma lo que falta con su movimiento, lo rebaja y lo deja en la auditoría', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 2000, '2027-01-10');
  ok(sell(c, [line(c.meloxicam, 5000)], { expectedTotal: 1250 }));
  const item = stockOf(c, c.meloxicam.id);
  assert.equal(item.stockMilli, 0);
  const ops = c.db
    .prepare('SELECT kind, reference_id IS NOT NULL AS ref FROM inventory_operations WHERE item_id = ? ORDER BY rowid')
    .all(c.meloxicam.id);
  assert.deepEqual(
    ops.map((o) => [o.kind, o.ref]),
    [
      ['entry', 0],
      ['unregistered_stock', 1],
      ['sale', 1],
    ],
  );
  const row = c.db.prepare("SELECT * FROM audit_log WHERE action = 'sale_without_stock'").get();
  assert.equal(row.entity, 'product');
  assert.equal(
    auditDetail({ action: row.action, entity: 'product', before: JSON.parse(row.before_value), after: JSON.parse(row.after_value) }),
    'Venta: P-000001. Cantidad: 3 pastillas. Existencia: de 2 pastillas a 5 pastillas',
  );
  // Lo que faltaba se costea con el costo del producto.
  assert.equal(c.db.prepare('SELECT cost_cents FROM sale_lines').pluck().get(), 2 * 100 + 3 * 100);
  // Dos líneas del mismo producto: la segunda ve lo que ya rebajó la primera.
  c.entry(c.meloxicam.id, 3000, '2027-02-10');
  ok(sell(c, [line(c.meloxicam, 2000), line(c.meloxicam, 2000)], { expectedTotal: 1000 }));
  assert.equal(stockOf(c, c.meloxicam.id).stockMilli, 0);
  assert.equal(c.db.prepare("SELECT count(*) FROM inventory_operations WHERE kind = 'unregistered_stock'").pluck().get(), 2);
});

test('un producto desactivado no se vende ni aparece al buscar para vender', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 2000, '2026-12-01');
  const found = ok(c.call('sales.search', { search: 'MED-001' })).rows;
  assert.deepEqual(
    found.map((r) => [r.name, r.kind, r.stockMilli]),
    [['Meloxicam 15 mg', 'product', 2000]],
  );
  ok(c.call('products.setActive', { id: c.meloxicam.id, active: false }));
  assert.deepEqual(ok(c.call('sales.search', { search: 'meloxicam' })).rows, []);
  fails(sell(c, [line(c.meloxicam, 1000)]), 'lines.0.itemId', 'Meloxicam 15 mg está desactivado y ya no se vende. Quitar la línea.');
  // Los servicios también se buscan, y el código exacto va primero.
  c.product({ code: 'SER-0010', name: 'Antes que consulta' });
  const services = ok(c.call('sales.search', { search: 'ser-001' })).rows;
  assert.deepEqual(
    services.map((r) => r.code),
    ['SER-001', 'SER-0010'],
  );
  assert.deepEqual(services[0], { id: c.consulta.id, kind: 'service', code: 'SER-001', name: 'Consulta', priceCents: 30000 });
  assert.deepEqual(ok(c.call('sales.search', { search: '  ' })).rows, []);
});

test('la búsqueda avisa cuando el lote que sale primero ya venció', async (t) => {
  const c = await shop(t);
  // La entrada no acepta fechas pasadas: el lote vencido entra con un ajuste de conteo.
  ok(
    c.call('inventory.adjust', {
      id: uuid(),
      itemId: c.meloxicam.id,
      direction: 'in',
      reason: 'count',
      quantityMilli: 1000,
      expiresOn: '2026-11-10',
    }),
  );
  c.entry(c.meloxicam.id, 5000, '2027-01-01');
  const [row] = ok(c.call('sales.search', { search: 'melox' })).rows;
  assert.deepEqual(row.expiredLot, { expiresOn: '2026-11-10', daysLeft: -5 });
  assert.deepEqual(row.saleUnits, []);
  // Se vende igual, y sale primero el vencido.
  ok(sell(c, [line(c.meloxicam, 1000)], { expectedTotal: 250 }));
  assert.equal(ok(c.call('sales.search', { search: 'melox' })).rows[0].expiredLot, null);
});

test('anular una venta devuelve lo vendido a sus lotes y la deja marcada, con motivo y en la auditoría', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 3000, '2026-12-01');
  c.entry(c.meloxicam.id, 3000, '2027-05-01');
  const sale = ok(sell(c, [line(c.meloxicam, 4000), line(c.consulta, 1000)], { expectedTotal: 31000 })).sale;
  fails(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: '  ' }), 'reason', 'Escribir el motivo de la anulación.');
  const voidId = uuid();
  const voided = ok(c.call('sales.void', { id: voidId, saleId: sale.id, reason: 'Se cobró al cliente equivocado' })).sale;
  assert.equal(voided.status, 'voided');
  assert.equal(voided.void.reason, 'Se cobró al cliente equivocado');
  assert.equal(voided.voidable, false);
  assert.equal(voided.returnable, false);
  assert.deepEqual(lotStocks(stockOf(c, c.meloxicam.id)), [
    ['2026-12-01', 3000],
    ['2027-05-01', 3000],
  ]);
  assert.equal(ok(c.call('sales.void', { id: voidId, saleId: sale.id, reason: 'otra vez' })).duplicate, true);
  const again = c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'otra vez' });
  fails(again, null, ALREADY_VOIDED);
  // Con este código la pantalla cierra la ventana y vuelve a cargar la venta.
  assert.equal(again.code, SALE_CHANGED);
  assert.equal(c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [] }).code, SALE_CHANGED);
  const audit = c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'sale_voided'").pluck().get();
  assert.equal(
    auditDetail({ action: 'sale_voided', entity: 'sale', after: JSON.parse(audit) }),
    'Venta: P-000001. Motivo de la anulación: Se cobró al cliente equivocado. Total de la venta: L 310.00',
  );
  // Las anuladas no suman en el día.
  assert.deepEqual(ok(c.call('sales.summary')), { date: '2026-11-15', count: 0, soldCents: 0, refundedCents: 0 });
  // La venta anulada no se anula desde el historial del producto.
  const kardex = ok(c.call('inventory.kardex', { itemId: c.meloxicam.id }));
  assert.equal(kardex.rows[0].kind, 'void');
  assert.equal(kardex.rows.find((r) => r.kind === 'sale').voidable, false);
});

test('devoluciones parciales: vuelven a los lotes de origen y devuelven lo cobrado con su parte del descuento', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 2000, '2026-12-01');
  c.entry(c.meloxicam.id, 5000, '2027-05-01');
  // 3 pastillas a L 2.50 = L 7.50 y una consulta de L 300, con L 10 de descuento al total.
  const sale = ok(
    sell(c, [line(c.meloxicam, 3000), line(c.consulta, 1000)], {
      totalDiscount: { kind: 'amount', value: 1000 },
      expectedTotal: 29750,
    }),
  ).sale;
  const med = sale.lines[0];
  assert.equal(med.netCents, 750 - 24);
  const giveBack = (qty, extra = {}) =>
    c.call('sales.return', {
      id: uuid(),
      saleId: sale.id,
      reason: 'Venía dañado',
      lines: [{ saleLineId: med.id, quantityMilli: qty }],
      ...extra,
    });
  fails(giveBack(4000), 'lines.0.quantityMilli', 'De Meloxicam 15 mg se pueden devolver hasta 3 pastillas.');
  fails(giveBack(1000, { reason: '' }), 'reason', 'Escribir el motivo de la devolución.');
  fails(
    c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [{ saleLineId: sale.lines[1].id, quantityMilli: 1000 }] }),
    'lines.0.quantityMilli',
    'Un servicio no se devuelve. Quitar la línea de la devolución.',
  );
  fails(
    c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [] }),
    'lines',
    'Marcar al menos un producto para devolver.',
  );
  // Una por una, las tres devoluciones suman lo mismo que una sola: 726 centavos.
  const refunds = [];
  for (let i = 0; i < 3; i += 1) {
    const after = ok(giveBack(1000)).sale;
    refunds.push(after.returns.at(-1).refundCents);
  }
  assert.deepEqual(refunds, [242, 242, 242]);
  const after = ok(c.call('sales.get', { id: sale.id }));
  assert.equal(after.refundedCents, 726);
  assert.equal(after.status, 'returned');
  assert.equal(after.returnable, false);
  assert.equal(after.voidable, false);
  fails(giveBack(1000), null, NOTHING_TO_RETURN);
  assert.equal(giveBack(1000).code, SALE_CHANGED);
  const voidAfter = c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'x' });
  fails(voidAfter, null, VOID_WITH_RETURNS);
  assert.equal(voidAfter.code, SALE_CHANGED);
  // Lo devuelto vuelve a los lotes de los que salió, último tocado primero: el de mayo y luego el de diciembre.
  assert.deepEqual(lotStocks(stockOf(c, c.meloxicam.id)), [
    ['2026-12-01', 2000],
    ['2027-05-01', 5000],
  ]);
  // Inicio resta lo devuelto hoy.
  assert.deepEqual(ok(c.call('sales.summary')), { date: '2026-11-15', count: 1, soldCents: 29750 - 726, refundedCents: 726 });
  const audit = c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'sale_returned' ORDER BY id").pluck().get();
  assert.equal(
    auditDetail({ action: 'sale_returned', entity: 'sale', after: JSON.parse(audit) }),
    'Venta: P-000001. Productos devueltos: Meloxicam 15 mg: 1 pastilla. Monto devuelto: L 2.42. Motivo de la devolución: Venía dañado',
  );
});

test('devolución de sacos: vuelve en libras al inventario', async (t) => {
  const c = await shop(t);
  c.entry(c.concentrado.id, 200000, null, 800);
  const sale = ok(sell(c, [line(c.concentrado, 2000, { saleUnitId: c.saco.id, priceCents: 95000 })], { expectedTotal: 190000 })).sale;
  assert.equal(stockOf(c, c.concentrado.id).stockMilli, 0);
  const returned = ok(
    c.call('sales.return', {
      id: uuid(),
      saleId: sale.id,
      reason: 'Saco roto',
      lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 500 }],
    }),
  ).sale;
  assert.equal(returned.refundedCents, 47500);
  assert.equal(returned.lines[0].allowsFraction, true);
  assert.equal(stockOf(c, c.concentrado.id).stockMilli, 50000);
});

test('ventas registradas: por fecha local, por número y con lo vendido del filtro', async (t) => {
  const c = await shop(t);
  const first = ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale;
  c.clock.advance(60 * 14); // 23:00 en Honduras: todavía es 2026-11-15.
  await c.relogin();
  ok(sell(c, [line(c.consulta, 2000)], { expectedTotal: 60000 }));
  c.clock.advance(60 * 2); // 01:00 del 16.
  await c.relogin();
  newCashDay(c);
  ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 }));
  ok(c.call('sales.void', { id: uuid(), saleId: first.id, reason: 'Error' }));
  const day = ok(c.call('sales.list', { date: '2026-11-15' }));
  assert.deepEqual(
    day.rows.map((r) => [r.code, r.status]),
    [
      ['P-000002', 'active'],
      ['P-000001', 'voided'],
    ],
  );
  assert.deepEqual(day.totals, { activeCount: 1, soldCents: 60000 });
  assert.deepEqual(
    ok(c.call('sales.list', { search: '3' })).rows.map((r) => r.code),
    ['P-000003'],
  );
  assert.deepEqual(
    ok(c.call('sales.list', { search: 'p-000002' })).rows.map((r) => r.code),
    ['P-000002'],
  );
  // Con letra, la venta de esa sucursal; un texto que no es un número no busca por número.
  assert.deepEqual(
    ok(c.call('sales.list', { search: 'p2' })).rows.map((r) => r.code),
    ['P-000002'],
  );
  assert.deepEqual(ok(c.call('sales.list', { search: 'C-000002' })).rows, []);
  assert.deepEqual(ok(c.call('sales.list', { search: '0.2' })).rows, []);
  assert.deepEqual(ok(c.call('sales.list', { search: '2.0' })).rows, []);
  assert.equal(ok(c.call('sales.list', {})).total, 3);
  fails(c.call('sales.list', { date: '2026-02-30' }), 'date', 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.');
  fails(c.call('sales.get', { id: uuid() }), null, 'No se encontró la venta. Volver a Ventas registradas.');
  assert.deepEqual(ok(c.call('sales.summary')), { date: '2026-11-16', count: 1, soldCents: 30000, refundedCents: 0 });
});

test('el superadmin consulta las ventas pero no vende, no anula ni devuelve', async (t) => {
  const c = await shop(t);
  const sale = ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale;
  ok(c.call('session.logout'));
  await loginReady(c.sessions, 'moises', PASSWORDS.superadmin);
  assert.equal(ok(c.call('sales.list', {})).total, 1);
  fails(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 }), null, FORBIDDEN);
  fails(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'x' }), null, FORBIDDEN);
  fails(c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [] }), null, FORBIDDEN);
});

test('si algo falla al guardar, no queda nada de la venta: ni líneas, ni pagos, ni movimientos (RD-29)', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 1000, '2027-01-01');
  c.db.exec("CREATE TEMP TRIGGER fail_payment BEFORE INSERT ON sale_payments BEGIN SELECT RAISE(ABORT, 'disco lleno'); END");
  const response = sell(c, [line(c.meloxicam, 3000)], { expectedTotal: 750 });
  assert.equal(response.ok, false);
  assert.equal(c.logged.length, 1);
  for (const table of ['sales', 'sale_lines', 'sale_payments'])
    assert.equal(c.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), 0, table);
  assert.equal(c.db.prepare("SELECT count(*) FROM inventory_operations WHERE kind != 'entry'").pluck().get(), 0);
  assert.equal(
    c.db
      .prepare("SELECT count(*) FROM audit_log WHERE action IN ('sale_discount', 'sale_without_stock', 'sale_price_changed')")
      .pluck()
      .get(),
    0,
  );
  assert.equal(stockOf(c, c.meloxicam.id).stockMilli, 1000);
});

test('las ventas, sus líneas, pagos, anulaciones y devoluciones no se cambian ni se borran', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 2000, '2027-01-01');
  const sale = ok(sell(c, [line(c.meloxicam, 2000)], { expectedTotal: 500 })).sale;
  ok(c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 1000 }] }));
  ok(c.call('sales.void', { id: uuid(), saleId: ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale.id, reason: 'x' }));
  for (const table of ['sales', 'sale_lines', 'sale_payments', 'sale_voids', 'sale_returns', 'sale_return_lines']) {
    assert.throws(() => c.db.prepare(`DELETE FROM ${table}`).run(), /no se pueden borrar/, table);
    assert.throws(() => c.db.prepare(`UPDATE ${table} SET rowid = rowid`).run(), /no se pueden cambiar/, table);
  }
});

const WHOLE_ONLY = 'Este producto se maneja por unidad: la cantidad tiene que ser entera.';

test('la devolución respeta si el producto admite fracción, en la unidad vendida como en la venta', async (t) => {
  const c = await shop(t);
  const caja = ok(c.call('saleUnits.create', { itemId: c.meloxicam.id, name: 'Caja de 10', factorMilli: 10000, priceCents: 2000 }))
    .saleUnits[0];
  c.entry(c.meloxicam.id, 20000, '2027-05-01');
  const sale = ok(
    sell(c, [line(c.meloxicam, 2000), line(c.meloxicam, 1000, { saleUnitId: caja.id, priceCents: 2000 })], { expectedTotal: 2500 }),
  ).sale;
  // La pantalla revisa la fracción al escribir con allowsFraction de cada línea.
  assert.deepEqual(
    ok(c.call('sales.get', { id: sale.id })).lines.map((l) => l.allowsFraction),
    [false, false],
  );
  const giveBack = (saleLineId, quantityMilli) =>
    c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'Venía dañado', lines: [{ saleLineId, quantityMilli }] });
  // Media pastilla y media caja (5 pastillas) se rechazan: el producto se vende por unidad.
  fails(giveBack(sale.lines[0].id, 500), 'lines.0.quantityMilli', WHOLE_ONLY);
  fails(giveBack(sale.lines[1].id, 500), 'lines.0.quantityMilli', WHOLE_ONLY);
  assert.equal(c.db.prepare('SELECT count(*) FROM sale_returns').pluck().get(), 0);
  assert.equal(stockOf(c, c.meloxicam.id).stockMilli, 8000);
  ok(giveBack(sale.lines[1].id, 1000));
  assert.equal(stockOf(c, c.meloxicam.id).stockMilli, 18000);
});

test('anular una venta sin existencia deja el inventario como antes de la venta', async (t) => {
  const c = await shop(t);
  c.entry(c.concentrado.id, 500, null, 800);
  // Con media libra en existencia se venden 5: entran 4.5 como venta sin existencia.
  const sale = ok(sell(c, [line(c.concentrado, 5000), line(c.meloxicam, 3000)], { expectedTotal: 5250 + 750 })).sale;
  assert.equal(stockOf(c, c.concentrado.id).stockMilli, 0);
  // La venta sin existencia no se anula desde Inventario, ni antes ni después de anular la venta.
  const unregistered = () =>
    c.db.prepare("SELECT id FROM inventory_operations WHERE kind = 'unregistered_stock' AND item_id = ?").pluck().get(c.concentrado.id);
  const voidFromInventory = () => c.call('inventory.void', { id: uuid(), operationId: unregistered(), reason: 'Error' });
  fails(voidFromInventory(), null, 'Esta operación no se anula desde el inventario.');
  ok(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'Se cobró dos veces' }));
  assert.deepEqual(lotStocks(stockOf(c, c.concentrado.id)), [[null, 500]]);
  // El meloxicam no tenía existencia: el lote sin fecha que creó la venta queda en 0 y no se muestra.
  const meloxicam = stockOf(c, c.meloxicam.id);
  assert.equal(meloxicam.stockMilli, 0);
  assert.deepEqual(meloxicam.lots, []);
  fails(voidFromInventory(), null, 'Esta operación no se anula desde el inventario.');
  const kardex = ok(c.call('inventory.kardex', { itemId: c.concentrado.id }));
  assert.deepEqual(
    kardex.rows.map((r) => [r.kind, r.qtyMilli]),
    [
      ['void', -4500],
      ['void', 5000],
      ['sale', -5000],
      ['unregistered_stock', 4500],
      ['entry', 500],
    ],
  );
});

test('doble Enter en devolver: el mismo id devuelve una sola vez, y con otros datos o en otra venta se rechaza', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 10000, '2027-05-01');
  const sale = ok(sell(c, [line(c.meloxicam, 3000)], { expectedTotal: 750 })).sale;
  const other = ok(sell(c, [line(c.meloxicam, 3000)], { expectedTotal: 750 })).sale;
  const args = { id: uuid(), saleId: sale.id, reason: 'Venía dañado', lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 1000 }] };
  assert.equal(ok(c.call('sales.return', args)).duplicate, false);
  const again = ok(c.call('sales.return', args));
  assert.equal(again.duplicate, true);
  assert.equal(again.sale.refundedCents, 250);
  assert.equal(again.sale.returns.length, 1);
  assert.equal(stockOf(c, c.meloxicam.id).stockMilli, 5000);
  const RETURN_REPEATED = 'Esta devolución ya se registró con otros datos. Volver a abrir la venta para ver su estado.';
  fails(c.call('sales.return', { ...args, lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 2000 }] }), null, RETURN_REPEATED);
  fails(
    c.call('sales.return', { ...args, saleId: other.id, lines: [{ saleLineId: other.lines[0].id, quantityMilli: 1000 }] }),
    null,
    RETURN_REPEATED,
  );
  assert.equal(c.db.prepare('SELECT count(*) FROM sale_returns').pluck().get(), 1);
});

test('lo devuelto resta el día en que se devolvió, en Ventas registradas y en Inicio', async (t) => {
  const c = await shop(t);
  const sale = ok(sell(c, [line(c.consulta, 1000), line(c.meloxicam, 2000)], { expectedTotal: 30500 })).sale;
  c.clock.advance(60 * 24); // 09:00 del 16.
  await c.relogin();
  newCashDay(c);
  ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 }));
  ok(c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [{ saleLineId: sale.lines[1].id, quantityMilli: 1000 }] }));
  assert.deepEqual(ok(c.call('sales.list', { date: '2026-11-15' })).totals, { activeCount: 1, soldCents: 30500 });
  assert.deepEqual(ok(c.call('sales.list', { date: '2026-11-16' })).totals, { activeCount: 1, soldCents: 30000 - 250 });
  assert.deepEqual(ok(c.call('sales.list', {})).totals, { activeCount: 2, soldCents: 60500 - 250 });
  // Con la búsqueda, solo cuentan las devoluciones de las ventas que encuentra.
  assert.deepEqual(ok(c.call('sales.list', { date: '2026-11-16', search: 'P-000002' })).totals, { activeCount: 1, soldCents: 30000 });
  assert.deepEqual(ok(c.call('sales.summary')), { date: '2026-11-16', count: 1, soldCents: 30000 - 250, refundedCents: 250 });
});

test('ventas registradas: una venta a crédito con dos devoluciones cuenta una vez en los totales', async (t) => {
  const c = await shop(t);
  c.entry(c.meloxicam.id, 10000, '2027-05-01');
  const juan = ok(c.call('customers.create', { name: 'Juan Pérez', creditLimitCents: 100000 }));
  // 4 pastillas a L 2.50 y una consulta: L 310.00, con L 100.00 en efectivo y L 210.00 a crédito.
  const credit = ok(
    c.call('sales.create', {
      id: uuid(),
      lines: [line(c.meloxicam, 4000), line(c.consulta, 1000)],
      totalDiscount: null,
      payments: [{ method: 'cash', amountCents: 10000 }],
      cashReceivedCents: null,
      credit: { customerId: juan.id, overLimitAccepted: false },
    }),
  ).sale;
  const giveBack = () =>
    ok(
      c.call('sales.return', {
        id: uuid(),
        saleId: credit.id,
        reason: 'Venía dañado',
        lines: [{ saleLineId: credit.lines[0].id, quantityMilli: 1000 }],
      }),
    );
  giveBack();
  giveBack();
  const voided = ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale;
  ok(c.call('sales.void', { id: uuid(), saleId: voided.id, reason: 'Error' }));
  ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 }));
  const all = ok(c.call('sales.list', {}));
  assert.equal(all.total, 3);
  assert.deepEqual(all.totals, { activeCount: 2, soldCents: 31000 + 30000 - 500 });
  const row = all.rows.find((r) => r.id === credit.id);
  assert.deepEqual([row.refundedCents, row.creditCents, row.customerName], [500, 21000, 'Juan Pérez']);
  const found = ok(c.call('sales.list', { search: 'P-000001' }));
  assert.equal(found.total, 1);
  assert.deepEqual(found.totals, { activeCount: 1, soldCents: 31000 - 500 });
  const day = ok(c.call('sales.list', { date: '2026-11-15' }));
  assert.equal(day.total, 3);
  assert.deepEqual(day.totals, all.totals);
});

test('cantidades e importes en el límite: L 0.00, demasiado grandes y con más de 3 decimales', async (t) => {
  const c = await shop(t);
  const sal = c.product({
    code: 'ALI-002',
    name: 'Sal mineral',
    unitId: c.concentrado.unitId,
    allowsFraction: true,
    tracksExpiry: false,
    priceCents: 400,
  });
  const bolsa = ok(c.call('saleUnits.create', { itemId: sal.id, name: 'Bolsa de 1.5', factorMilli: 1500, priceCents: 600 })).saleUnits[0];
  // Una milésima a L 4.00 da L 0.004: redondea a L 0.00.
  fails(sell(c, [line(sal, 1)]), 'lines.0.quantityMilli', LINE_ROUNDS_TO_ZERO);
  fails(
    sell(c, [line(c.consulta, 1000), line(c.consulta, MAX_QUANTITY_MILLI - (MAX_QUANTITY_MILLI % 1000))]),
    'lines.1.quantityMilli',
    SALE_TOO_LARGE,
  );
  fails(sell(c, [line(c.consulta, 1500)]), 'lines.0.quantityMilli', 'La cantidad de un servicio tiene que ser entera.');
  fails(
    sell(c, [line(c.consulta, 1000)], { totalDiscount: { kind: 'amount', value: 10 ** 14 } }),
    'totalDiscount',
    'El descuento pasa de L 999,999,999,999.99. Escribir un monto menor.',
  );
  // 0.001 bolsa de 1.5 libras son 0.0015 libras.
  fails(
    sell(c, [line(sal, 1, { saleUnitId: bolsa.id, priceCents: 600 })]),
    'lines.0.quantityMilli',
    'La cantidad en libras quedaría con más de 3 decimales. Escribir otra cantidad.',
  );
  // En sacos de 100 libras la cantidad cabe, pero en libras pasa del máximo.
  fails(
    sell(c, [line(c.concentrado, MAX_QUANTITY_MILLI, { saleUnitId: c.saco.id, priceCents: 95000 })]),
    'lines.0.quantityMilli',
    QUANTITY_TOO_LARGE,
  );
  fails(
    sell(
      c,
      Array.from({ length: SALE_LINES_MAX + 1 }, () => line(c.consulta, 1000)),
    ),
    null,
    `Una venta admite hasta ${SALE_LINES_MAX} líneas. Cobrar estas y registrar el resto en otra venta.`,
  );
  // En la devolución, la misma regla de los 3 decimales.
  c.entry(sal.id, 3000, null);
  const sale = ok(sell(c, [line(sal, 2000, { saleUnitId: bolsa.id, priceCents: 600 })], { expectedTotal: 1200 })).sale;
  fails(
    c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 1 }] }),
    'lines.0.quantityMilli',
    'La cantidad quedaría con más de 3 decimales en la unidad del producto. Escribir otra.',
  );
  assert.equal(c.db.prepare('SELECT count(*) FROM sales').pluck().get(), 1);
});

test('una venta solo de servicios no tiene nada que devolver', async (t) => {
  const c = await shop(t);
  const sale = ok(sell(c, [line(c.consulta, 1000)], { expectedTotal: 30000 })).sale;
  fails(
    c.call('sales.return', { id: uuid(), saleId: sale.id, reason: 'x', lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 1000 }] }),
    null,
    'Esta venta solo tiene servicios: no hay productos para devolver.',
  );
});
