import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, preparedDb } from './helpers.js';
import { LOGIN_REQUIRED, MUST_CHANGE } from '../../src/main/auth/sessions.js';
import { buildReport } from '../../src/main/reports.js';
import { REPORTS, RANGE_ORDER, REPORT_MISSING, futureDay, futureMonth } from '../../src/renderer/js/shared/reports.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const uuid = () => crypto.randomUUID();
const day = (date) => ({ mode: 'day', date });
const range = (from, to) => ({ mode: 'range', from, to });
const value = (report, label) => {
  const item = report.summary.find((s) => s.label === label);
  assert.ok(item, `sin "${label}" en ${report.key}: ${report.summary.map((s) => s.label).join(' | ')}`);
  return item.value;
};
const sectionOf = (report, key) => report.sections.find((s) => s.key === key);
const rowsOf = (report, key) => sectionOf(report, key).rows;

// Datos fijos con los totales calculados a mano en los comentarios. El reloj empieza el 2026-11-15 a las 09:00 en
// Honduras (15:00 UTC); cada paso pone la hora con at(), en UTC.
async function shop(t) {
  const ctx = await preparedDb(t);
  ctx.db.prepare('UPDATE branch_settings SET fixed_fund_cents = 100000, min_quantity_milli = 10000').run();
  const { password } = await loginReady(ctx.sessions, 'cajero');
  const call = (name, args) => ctx.api.call(name, args);
  const at = async (iso) => {
    const minutes = (new Date(iso).getTime() - ctx.clock.now().getTime()) / 60_000;
    assert.ok(minutes >= 0, `el reloj no vuelve atrás: ${iso}`);
    ctx.clock.advance(minutes);
    await ctx.sessions.login({ username: 'cajero', password });
  };
  const report = (key, period, pages) => ok(call('reports.get', { key, period, pages }));
  const full = (key, period) => buildReport(ctx.db, key, period ? { ...period, label: '' } : null, ctx.clock.now());
  return { ...ctx, call, at, report, full };
}

async function seeded(t) {
  const c = await shop(t);
  const { call } = c;
  const medicinas = ok(call('categories.create', { name: 'Medicinas' }));
  const pastilla = ok(call('units.create', { name: 'pastilla' }));
  const libra = ok(call('units.create', { name: 'libra' }));
  const frasco = ok(call('units.create', { name: 'frasco' }));
  const product = (code, name, unitId, extra = {}) =>
    ok(
      call('products.create', {
        code,
        name,
        categoryId: medicinas.id,
        unitId,
        allowsFraction: false,
        tracksExpiry: false,
        costCents: 100,
        priceCents: 1250,
        ...extra,
      }),
    );
  const a = product('A-1', 'Meloxicam', pastilla.id);
  const b = product('B-1', 'Alimento', libra.id, { allowsFraction: true, tracksExpiry: true, priceCents: 2500 });
  product('C-1', 'Collar', pastilla.id);
  const vacuna = product('D-1', 'Vacuna', frasco.id, { tracksExpiry: true });
  const shampoo = product('E-1', 'Shampoo', frasco.id);
  const saco = ok(call('saleUnits.create', { itemId: b.id, name: 'Saco', factorMilli: 100000, priceCents: 240000 })).saleUnits[0];
  const consulta = ok(call('services.create', { code: 'S-1', name: 'Consulta', priceCents: 30000 }));
  // A: lote 1 con 10 pastillas a L 3.33 y lote 2 con 10 a L 3.50. B: 2 sacos a L 1,500.00 (L 15.00 la libra) que vencen el
  // 2026-12-01 y 50 libras a L 16.00 que vencen el 2027-06-01.
  ok(call('inventory.entry', { id: uuid(), itemId: a.id, quantityMilli: 10000, unitCostCents: 333 }));
  ok(call('inventory.entry', { id: uuid(), itemId: a.id, quantityMilli: 10000, unitCostCents: 350 }));
  ok(
    call('inventory.entry', {
      id: uuid(),
      itemId: b.id,
      saleUnitId: saco.id,
      quantityMilli: 2000,
      unitCostCents: 150000,
      expiresOn: '2026-12-01',
    }),
  );
  ok(call('inventory.entry', { id: uuid(), itemId: b.id, quantityMilli: 50000, unitCostCents: 1600, expiresOn: '2027-06-01' }));
  // D: 10 frascos a L 50.00 que vencen el 2026-11-16, justo la cantidad mínima. E: 3 frascos a L 20.00, y se desactiva.
  ok(call('inventory.entry', { id: uuid(), itemId: vacuna.id, quantityMilli: 10000, unitCostCents: 5000, expiresOn: '2026-11-16' }));
  ok(call('inventory.entry', { id: uuid(), itemId: shampoo.id, quantityMilli: 3000, unitCostCents: 2000 }));
  ok(call('products.setActive', { id: shampoo.id, active: false }));
  const juan = ok(call('customers.create', { name: 'Juan Pérez', identity: '0801-1990-12345', creditLimitCents: 100000 }));
  const line = (item, quantityMilli, extra = {}) => ({
    itemId: item.id,
    saleUnitId: null,
    quantityMilli,
    priceCents: item.priceCents,
    discount: null,
    ...extra,
  });
  const sell = (lines, payments, extra = {}) =>
    ok(call('sales.create', { id: uuid(), lines, totalDiscount: null, payments, cashReceivedCents: null, ...extra })).sale;

  // Día 1, 2026-11-15. Caja con L 1,000.00.
  ok(call('cash.open', { id: uuid(), openingFundCents: 100000 }));
  // Venta 1: 12 pastillas de A, L 150.00. Salen 10 del lote 1 (L 33.30) y 2 del lote 2 (L 7.00): costo L 40.30.
  const s1 = sell([line(a, 12000)], [{ method: 'cash', amountCents: 15000 }]);
  // Venta 2: 2.5 libras de B con 10 % (L 62.50 - L 6.25 = L 56.25, costo L 37.50) y la consulta a L 250.00 (sugerido L 300.00).
  sell(
    [line(b, 2500, { discount: { kind: 'percent', value: 1000 } }), line(consulta, 1000, { priceCents: 25000 })],
    [
      { method: 'transfer', amountCents: 20000 },
      { method: 'cash', amountCents: 10625 },
    ],
  );
  // Venta 3: 3 pastillas con L 0.50 de descuento al total, L 37.00. Se anula en la misma caja.
  const s3 = sell([line(a, 3000)], [{ method: 'cash', amountCents: 3700 }], { totalDiscount: { kind: 'amount', value: 50 } });
  ok(call('sales.void', { id: uuid(), saleId: s3.id, reason: 'Se arrepintió' }));
  // Venta 6: 1 pastilla con L 1.00 de descuento (L 11.50) y la consulta a L 280.00, L 291.50. Se anula en la misma caja.
  const s6 = sell(
    [line(a, 1000, { discount: { kind: 'amount', value: 100 } }), line(consulta, 1000, { priceCents: 28000 })],
    [{ method: 'cash', amountCents: 29150 }],
  );
  ok(call('sales.void', { id: uuid(), saleId: s6.id, reason: 'Cobro repetido' }));
  // Venta 4 a crédito: 2 pastillas, L 25.00, con L 10.00 pagados. Costo L 7.00 del lote 2.
  const s4 = sell([line(a, 2000)], [{ method: 'cash', amountCents: 1000 }], { credit: { customerId: juan.id, overLimitAccepted: false } });
  ok(call('cash.withdraw', { id: uuid(), amountCents: 2000, reason: 'Agua' }));
  const wrong = uuid();
  ok(call('cash.withdraw', { id: wrong, amountCents: 500, reason: 'Por error' }));
  ok(call('cash.voidWithdrawal', { id: uuid(), withdrawalId: wrong, reason: 'Se registró dos veces' }));
  // Dañado: 1 pastilla del lote 2 (-L 3.50). Perdido: otra, que se anula.
  ok(call('inventory.adjust', { id: uuid(), itemId: a.id, direction: 'out', reason: 'damaged', quantityMilli: 1000, note: 'Se mojó' }));
  const lost = uuid();
  ok(call('inventory.adjust', { id: lost, itemId: a.id, direction: 'out', reason: 'lost', quantityMilli: 1000 }));
  ok(call('inventory.void', { id: uuid(), operationId: lost, reason: 'Apareció' }));
  // Esperado: 1,000.00 + 150.00 + 106.25 + 10.00 - 20.00 = 1,246.25. Se cuentan 1,246.00; se reabre y se vuelve a cerrar.
  await c.at('2026-11-16T01:00:00.000Z');
  const first = ok(call('cash.close', { id: uuid(), countedCashCents: 124600 })).session;
  ok(call('cash.reopen', { id: uuid(), sessionId: first.id, reason: 'Se volvió a contar' }));
  ok(call('cash.close', { id: uuid(), countedCashCents: 124600 }));

  // Día 2, 2026-11-16.
  await c.at('2026-11-16T15:00:00.000Z');
  ok(call('cash.open', { id: uuid(), openingFundCents: 100000 }));
  const paid = uuid();
  ok(call('credit.pay', { id: paid, customerId: juan.id, payments: [{ method: 'cash', amountCents: 1000 }] }));
  // Un abono de L 3.00 que se anula en la misma caja: no cuenta en Abonos ni baja el saldo.
  await c.at('2026-11-16T15:30:00.000Z');
  const twice = uuid();
  ok(call('credit.pay', { id: twice, customerId: juan.id, payments: [{ method: 'cash', amountCents: 300 }] }));
  ok(call('credit.voidPayment', { id: uuid(), paymentId: twice, reason: 'Se cobró dos veces' }));
  // Conteo: aparece 1 pastilla de A, que entra en un lote nuevo al costo del producto, L 1.00.
  ok(call('inventory.adjust', { id: uuid(), itemId: a.id, direction: 'in', reason: 'count', quantityMilli: 1000 }));
  // Devolución de 2 de las 12 pastillas de la venta 1: L 25.00. Vuelven al lote 2, a L 3.50: costo L 7.00.
  ok(call('sales.return', { id: uuid(), saleId: s1.id, reason: 'Sobraron', lines: [{ saleLineId: s1.lines[0].id, quantityMilli: 2000 }] }));
  // Venta 5 a las 11:58 PM del 16, al precio sugerido; la caja se cierra a las 12:05 AM del 17.
  await c.at('2026-11-17T05:58:00.000Z');
  sell([line(consulta, 1000)], [{ method: 'cash', amountCents: 30000 }]);
  await c.at('2026-11-17T06:05:00.000Z');
  // Esperado: 1,000.00 + 10.00 + 300.00 - 25.00 = 1,285.00.
  ok(call('cash.close', { id: uuid(), countedCashCents: 128500 }));
  return { ...c, a, b, juan, s4, paid };
}

test('cada reporte da los totales calculados a mano y las ventas cuadran con los cierres', async (t) => {
  const c = await seeded(t);
  const period = range('2026-11-15', '2026-11-16');

  const sales = c.report('ventas', period);
  assert.equal(sales.period.label, '2026-11-15 a 2026-11-16');
  assert.equal(value(sales, 'Ventas'), 4);
  assert.equal(value(sales, 'Productos'), 23125);
  assert.equal(value(sales, 'Servicios'), 55000);
  assert.equal(value(sales, 'Total vendido'), 78125);
  assert.equal(value(sales, 'Devoluciones'), 2500);
  assert.equal(value(sales, 'Vendido menos devoluciones'), 75625);
  // Ventas 3 y 6: L 37.00 + L 291.50.
  assert.equal(value(sales, 'Ventas anuladas (2), que no cuentan'), 32850);
  assert.deepEqual(
    rowsOf(sales, 'products').map((r) => [r.name, r.qtyMilli, r.soldCents, r.refundCents, r.netCents]),
    [
      ['Alimento', 2500, 5625, 0, 5625],
      ['Meloxicam', 14000, 17500, 2500, 15000],
    ],
  );
  assert.deepEqual(sectionOf(sales, 'products').totals.values, { soldCents: 23125, refundCents: 2500, netCents: 20625 });
  assert.deepEqual(
    rowsOf(sales, 'services').map((r) => [r.name, r.qtyMilli, r.soldCents]),
    [['Consulta', 2000, 55000]],
  );
  assert.deepEqual(
    rowsOf(sales, 'voided').map((r) => [r.totalCents, r.reason, r.voided]),
    [
      [3700, 'Se arrepintió', true],
      [29150, 'Cobro repetido', true],
    ],
  );

  // El total de ventas es el de los cierres de esos días, y los métodos de pago más lo que quedó a crédito lo suman.
  const cash = c.report('cierre-de-caja', period);
  const closings = c.db
    .prepare(
      `SELECT sum(json_extract(c.summary, '$.sales.totalCents')) FROM cash_closings c JOIN cash_sessions s ON s.id = c.session_id
       WHERE s.business_date BETWEEN '2026-11-15' AND '2026-11-16'
         AND NOT EXISTS (SELECT 1 FROM cash_reopenings r WHERE r.closing_id = c.id)`,
    )
    .pluck()
    .get();
  assert.equal(closings, 78125);
  assert.equal(value(cash, 'Ventas'), value(sales, 'Total vendido'));
  assert.deepEqual(
    rowsOf(cash, 'sessions').map((r) => [
      r.date,
      r.state,
      r.salesCents,
      r.paymentsCents,
      r.returnsCents,
      r.withdrawalsCents,
      r.expectedCents,
      r.countedCents,
      r.differenceCents,
    ]),
    [
      ['2026-11-15', 'Cerrada (1 reapertura)', 48125, 0, 0, 2000, 124625, 124600, -25],
      ['2026-11-16', 'Cerrada', 30000, 1000, 2500, 0, 128500, 128500, 0],
    ],
  );
  assert.equal(value(cash, 'Faltantes (1)'), 25);
  assert.equal(value(cash, 'Sobrantes (0)'), 0);
  assert.equal(value(cash, 'Ventas anuladas en la misma caja, que no cuentan'), 32850);
  assert.equal(value(cash, 'Ventas anuladas de otros días'), 0);
  assert.deepEqual(
    rowsOf(cash, 'methods').map((r) => [r.method, r.salesCents, r.paymentsCents, r.totalCents]),
    [
      ['Efectivo', 56625, 1000, 57625],
      ['Transferencia', 20000, 0, 20000],
      ['Tarjeta', 0, 0, 0],
      ['A crédito', 1500, null, 1500],
    ],
  );
  assert.equal(sectionOf(cash, 'methods').totals.values.salesCents, value(cash, 'Ventas'));

  // Ganancia con el costo del lote: A vendió 150.00 + 25.00 - 25.00 devueltos y costó 40.30 + 7.00 - 7.00.
  const profit = c.report('ganancia', period);
  assert.deepEqual(
    rowsOf(profit, 'products').map((r) => [r.name, r.qtyMilli, r.soldCents, r.costCents, r.profitCents]),
    [
      ['Alimento', 2500, 5625, 3750, 1875],
      ['Meloxicam', 12000, 15000, 4030, 10970],
    ],
  );
  assert.equal(value(profit, 'Ganancia en productos'), 12845);
  assert.equal(value(profit, 'Servicios, sin costo'), 55000);
  assert.equal(value(profit, 'Ganancia en productos más servicios'), 67845);
  const lineCosts = c.db.prepare("SELECT sum(cost_cents) FROM sale_lines WHERE item_kind = 'product'").pluck().get();
  // 40.30 + 37.50 + 10.50 (venta 3, anulada) + 7.00 + 3.50 (venta 6, anulada).
  assert.equal(lineCosts, 9880);

  // El abono anulado sale de Abonos y no es una devolución ni una anulación de venta.
  const receivables = c.report('cuentas-por-cobrar', period);
  assert.deepEqual(
    rowsOf(receivables, 'customers').map((r) => [
      r.name,
      r.openingCents,
      r.creditCents,
      r.paymentsCents,
      r.reductionsCents,
      r.closingCents,
    ]),
    [['Juan Pérez', 0, 1500, 1000, 0, 500]],
  );
  assert.deepEqual(
    rowsOf(receivables, 'movements').map((r) => [r.movement, r.amountCents]),
    [
      ['Compra a crédito', 1500],
      ['Abono', -1000],
      ['Abono', -300],
      ['Abono anulado', 300],
    ],
  );

  // Los descuentos y el precio de la venta 6, anulada, se ven marcados y no suman.
  const discounts = c.report('descuentos-y-devoluciones', period);
  assert.deepEqual(
    rowsOf(discounts, 'discounts').map((r) => [r.target, r.rate, r.discountCents, r.status]),
    [
      ['Alimento', 1000, 625, ''],
      ['Total de la venta', null, 50, 'Anulada'],
      ['Meloxicam', null, 100, 'Anulada'],
    ],
  );
  assert.equal(sectionOf(discounts, 'discounts').totals.values.discountCents, 625);
  assert.equal(value(discounts, 'Descuentos (1)'), 625);
  assert.deepEqual(
    rowsOf(discounts, 'returns').map((r) => [r.products, r.reason, r.refundCents, r.creditCents]),
    [['Meloxicam (2 pastillas)', 'Sobraron', 2500, null]],
  );
  assert.deepEqual(
    rowsOf(discounts, 'prices').map((r) => [r.name, r.suggestedCents, r.chargedCents, r.differenceCents, r.status]),
    [
      ['Consulta', 30000, 25000, -5000, ''],
      ['Consulta', 30000, 28000, -2000, 'Anulada'],
    ],
  );
  assert.equal(value(discounts, 'Servicios a otro precio (1)'), -5000);

  const withdrawals = c.report('salidas-de-caja', period);
  assert.deepEqual(
    rowsOf(withdrawals, 'withdrawals').map((r) => [r.reason, r.amountCents, r.status]),
    [
      ['Agua', 2000, ''],
      ['Por error', 500, 'Anulada: Se registró dos veces'],
    ],
  );
  assert.equal(value(withdrawals, 'Total de las salidas'), 2000);

  // El conteo suma 1 pastilla al costo del producto, L 1.00.
  const adjustments = c.report('perdidas-y-ajustes', period);
  assert.deepEqual(
    rowsOf(adjustments, 'adjustments').map((r) => [r.reason, r.qtyMilli, r.valueCents, r.status]),
    [
      ['Dañado', -1000, -350, ''],
      ['Perdido', -1000, -350, 'Anulado: Apareció'],
      ['Conteo', 1000, 100, ''],
    ],
  );
  assert.equal(value(adjustments, 'Rebajado del inventario'), -350);
  assert.equal(value(adjustments, 'Sumado por conteo'), 100);
  assert.equal(value(adjustments, 'Resultado'), -250);
  assert.deepEqual(
    rowsOf(adjustments, 'reasons').map((r) => [r.reason, r.count, r.valueCents]),
    [
      ['Dañado', 1, -350],
      ['Perdido', 0, 0],
      ['Vencido', 0, 0],
      ['Conteo', 1, 100],
    ],
  );

  // Sin movimiento: los activos sin ventas en el periodo. El Shampoo está desactivado y no aparece.
  const best = c.report('mas-vendidos', period);
  assert.deepEqual(
    rowsOf(best, 'sold').map((r) => [r.rank, r.name, r.qtyMilli, r.netCents]),
    [
      [1, 'Consulta', 2000, 55000],
      [2, 'Meloxicam', 12000, 15000],
      [3, 'Alimento', 2500, 5625],
    ],
  );
  assert.deepEqual(
    rowsOf(best, 'unsold').map((r) => [r.name, r.stockMilli, r.lastSaleAt]),
    [
      ['Collar', 0, null],
      ['Vacuna', 10000, null],
    ],
  );

  // Al momento: A tiene 7 pastillas en el lote 2 (L 24.50) y 1 del conteo (L 1.00); B, 197.5 lb a L 15.00 y 50 lb a
  // L 16.00 (L 3,762.50); D, 10 frascos (L 500.00); E, desactivado, 3 frascos (L 60.00).
  const inventory = c.report('inventario');
  assert.equal(inventory.period, null);
  assert.deepEqual(
    rowsOf(inventory, 'products').map((r) => [r.name, r.stockMilli, r.valueCents, r.status]),
    [
      ['Alimento', 247500, 376250, ''],
      ['Collar', 0, 0, 'Agotado'],
      ['Meloxicam', 8000, 2550, ''],
      ['Shampoo', 3000, 6000, 'Desactivado'],
      ['Vacuna', 10000, 50000, ''],
    ],
  );
  assert.equal(value(inventory, 'Valor de la mercadería'), 434800);

  // Hoy es 2026-11-17: D venció ayer; el lote de B del 2026-12-01 vence en 14 días (rojo); el de 2027 no aparece.
  const expiry = c.report('por-vencer');
  assert.deepEqual(
    rowsOf(expiry, 'lots').map((r) => [r.name, r.expiresOn, r.daysLeft, r.status, r.stockMilli, r.valueCents]),
    [
      ['Vacuna', '2026-11-16', -1, 'Vencido', 10000, 50000],
      ['Alimento', '2026-12-01', 14, 'Vence pronto', 197500, 296250],
    ],
  );
  assert.equal(value(expiry, 'Vencido'), 50000);
  assert.equal(value(expiry, 'Vence en 30 días o menos'), 296250);

  // Cantidad mínima 10: Collar agotado primero; Meloxicam con 8 y Vacuna con 10 justos. Vendido en 30 días: 12 + 2.
  const low = c.report('por-acabarse');
  assert.deepEqual(
    rowsOf(low, 'products').map((r) => [r.name, r.stockMilli, r.status, r.recentMilli]),
    [
      ['Collar', 0, 'Agotado', 0],
      ['Meloxicam', 8000, 'Por acabarse', 14000],
      ['Vacuna', 10000, 'Por acabarse', 0],
    ],
  );
  assert.equal(value(low, 'Cantidad mínima'), '10');
});

test('una venta de las 11:58 PM cae en su día local y una anulación de otro día se refleja', async (t) => {
  const c = await seeded(t);
  assert.equal(value(c.report('ventas', day('2026-11-16')), 'Total vendido'), 30000);
  assert.equal(value(c.report('ventas', day('2026-11-17')), 'Total vendido'), 0);
  assert.equal(value(c.report('ventas', { mode: 'month', month: '2026-11' }), 'Total vendido'), 78125);
  assert.deepEqual(
    rowsOf(c.report('cierre-de-caja', day('2026-11-16')), 'sessions').map((r) => r.salesCents),
    [30000],
  );

  // Día 3: se anulan la venta a crédito del día 1 y el abono de L 10.00 del día 2. Salen de Ventas y de Abonos de su
  // día; los cierres de esos días no cambian y la caja de hoy devuelve su efectivo como anulado de otros días.
  await c.at('2026-11-17T15:00:00.000Z');
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 100000 }));
  ok(c.call('sales.void', { id: uuid(), saleId: c.s4.id, reason: 'Error de cliente' }));
  ok(c.call('credit.voidPayment', { id: uuid(), paymentId: c.paid, reason: 'Abono de otro cliente' }));
  const sales = c.report('ventas', day('2026-11-15'));
  assert.equal(value(sales, 'Total vendido'), 45625);
  assert.equal(value(sales, 'Ventas anuladas (3), que no cuentan'), 35350);
  const cash = c.report('cierre-de-caja', range('2026-11-15', '2026-11-17'));
  assert.deepEqual(
    rowsOf(cash, 'sessions').map((r) => [r.date, r.state, r.salesCents, r.expectedCents]),
    [
      ['2026-11-15', 'Cerrada (1 reapertura)', 48125, 124625],
      ['2026-11-16', 'Cerrada', 30000, 128500],
      ['2026-11-17', 'Abierta', 0, 98000],
    ],
  );
  // La venta 4 fue L 25.00: L 10.00 en efectivo y L 15.00 a crédito.
  assert.equal(value(cash, 'Ventas anuladas de otros días'), 2500);
  assert.equal(value(cash, 'Abonos anulados de otros días'), 1000);
  assert.deepEqual(
    rowsOf(cash, 'methods').map((r) => [r.method, r.salesCents, r.earlierSalesCents, r.earlierPaymentsCents, r.totalCents]),
    [
      ['Efectivo', 56625, 1000, 1000, 55625],
      ['Transferencia', 20000, 0, 0, 20000],
      ['Tarjeta', 0, 0, 0, 0],
      ['A crédito', 1500, 1500, null, 0],
    ],
  );
  assert.equal(sectionOf(cash, 'methods').totals.values.earlierSalesCents, value(cash, 'Ventas anuladas de otros días'));
  // Ventas del rango = ventas de los cierres menos las ventas anuladas de otros días (decisión de la Fase 9).
  assert.equal(
    value(c.report('ventas', range('2026-11-15', '2026-11-17')), 'Total vendido'),
    value(cash, 'Ventas') - value(cash, 'Ventas anuladas de otros días'),
  );
  const receivables = c.report('cuentas-por-cobrar', range('2026-11-15', '2026-11-17'));
  assert.deepEqual(
    rowsOf(receivables, 'customers').map((r) => [r.creditCents, r.paymentsCents, r.reductionsCents, r.closingCents]),
    [[1500, 0, 1500, 0]],
  );
  // El día 17 Juan empieza con L 5.00 de saldo.
  assert.equal(rowsOf(c.report('cuentas-por-cobrar', day('2026-11-17')), 'customers')[0].openingCents, 500);
  // La anulación devolvió las 2 pastillas a su lote: la ganancia del día 1 ya no las cuenta.
  assert.equal(rowsOf(c.report('ganancia', day('2026-11-15')), 'products')[1].costCents, 4030);

  // Al otro día la caja del 17 sigue sin cerrar.
  await c.at('2026-11-18T15:00:00.000Z');
  assert.deepEqual(
    rowsOf(c.report('cierre-de-caja', day('2026-11-17')), 'sessions').map((r) => [r.state, r.countedCents, r.differenceCents]),
    [['Abierta desde otro día', null, null]],
  );
});

test('cada sección se pagina y los totales son de todas sus filas', async (t) => {
  const c = await shop(t);
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 100000 }));
  for (let i = 1; i <= 27; i += 1) ok(c.call('cash.withdraw', { id: uuid(), amountCents: 100 * i, reason: `Gasto ${i}` }));
  const first = c.report('salidas-de-caja', day('2026-11-15'));
  const s = sectionOf(first, 'withdrawals');
  assert.deepEqual([s.rows.length, s.total, s.page, s.pageSize, s.totals.values.amountCents], [25, 27, 1, 25, 37800]);
  const last = sectionOf(c.report('salidas-de-caja', day('2026-11-15'), { withdrawals: { page: 3, pageSize: 10 } }), 'withdrawals');
  assert.deepEqual(
    [last.rows.map((r) => r.reason), last.page, last.pageSize],
    [['Gasto 21', 'Gasto 22', 'Gasto 23', 'Gasto 24', 'Gasto 25', 'Gasto 26', 'Gasto 27'], 3, 10],
  );
  // Una página que no existe queda en la última; un tamaño que no es 10, 25 ni 50 vuelve a 25.
  const clamped = sectionOf(c.report('salidas-de-caja', day('2026-11-15'), { withdrawals: { page: 9, pageSize: 7 } }), 'withdrawals');
  assert.deepEqual([clamped.page, clamped.pageSize, clamped.rows.length], [2, 25, 2]);
  // La descarga recibe todas las filas.
  assert.equal(sectionOf(c.full('salidas-de-caja', { from: '2026-11-15', to: '2026-11-15' }), 'withdrawals').rows.length, 27);
});

test('sin datos, cada reporte abre con sus secciones vacías y su mensaje', async (t) => {
  const c = await shop(t);
  for (const r of REPORTS) {
    const report = c.report(r.key, r.periodic ? day('2026-11-15') : undefined);
    assert.equal(report.title, r.title);
    assert.ok(report.sections.length > 0, r.key);
    for (const s of report.sections) {
      assert.equal(s.total, 0, `${r.key} ${s.key}`);
      assert.ok(s.empty, `${r.key} ${s.key}`);
    }
  }
});

test('el periodo se revisa en la capa de datos y los permisos también', async (t) => {
  const c = await shop(t);
  const fails = (args, field, message) => {
    const response = c.call('reports.get', args);
    assert.equal(response.ok, false);
    assert.deepEqual([response.field, response.message], [field, message]);
  };
  fails({ key: 'otro' }, null, REPORT_MISSING);
  fails({ key: '__proto__' }, null, REPORT_MISSING);
  fails({ key: 'ventas' }, 'mode', 'Elegir si el reporte es por día, por mes o por un rango de fechas.');
  fails({ key: 'ventas', period: day('') }, 'date', 'Ingresar el día del reporte.');
  fails({ key: 'ventas', period: day('2026-02-30') }, 'date', 'La fecha 2026-02-30 no existe. Revisar el día y el mes.');
  fails({ key: 'ventas', period: { mode: 'month', month: '2026-13' } }, 'month', 'Seleccionar el mes del reporte.');
  fails({ key: 'ventas', period: range('2026-11-15', '') }, 'to', 'Ingresar el último día del rango.');
  fails({ key: 'ventas', period: range('2026-11-15', '2026-11-14') }, 'to', RANGE_ORDER);
  // Hoy es 2026-11-15 en la sucursal: no se piden días que todavía no pasaron.
  fails({ key: 'ventas', period: day('2026-11-16') }, 'date', futureDay('2026-11-15'));
  fails({ key: 'ventas', period: range('2026-11-16', '2026-11-20') }, 'from', futureDay('2026-11-15'));
  fails({ key: 'ventas', period: range('2026-11-01', '2026-11-16') }, 'to', futureDay('2026-11-15'));
  fails({ key: 'ventas', period: { mode: 'month', month: '2026-12' } }, 'month', futureMonth('2026-11-15'));
  ok(c.call('reports.get', { key: 'ventas', period: range('2026-11-01', '2026-11-15') }));
  // Los reportes al momento no piden periodo.
  ok(c.call('reports.get', { key: 'inventario', period: { mode: 'nada' } }));

  for (const username of ['administrador', 'moises']) {
    await loginReady(c.sessions, username, username === 'moises' ? 'clave-super-1' : undefined);
    ok(c.call('reports.get', { key: 'ganancia', period: day('2026-11-15') }));
  }
  c.sessions.logout();
  assert.equal(c.call('reports.get', { key: 'inventario' }).message, LOGIN_REQUIRED);
  // Con la clave inicial sin cambiar, tampoco.
  c.db.prepare("UPDATE users SET must_change_password = 1 WHERE role = 'cajero'").run();
  await c.sessions.login({ username: 'cajero', password: 'clave-cajero-1-nueva' });
  assert.equal(c.call('reports.get', { key: 'inventario' }).message, MUST_CHANGE);
});

// Los bordes: los 30 días de Por acabarse, la cantidad mínima justa, la última venta sin contar las anuladas, la
// devolución de una venta a crédito y una caja que quedó abierta de otro día.
test('los límites de cada cálculo caen del lado correcto', async (t) => {
  const c = await shop(t);
  const { call } = c;
  const category = ok(call('categories.create', { name: 'Accesorios' }));
  const unit = ok(call('units.create', { name: 'unidad' }));
  const product = (code, name, quantityMilli) => {
    const p = ok(
      call('products.create', {
        code,
        name,
        categoryId: category.id,
        unitId: unit.id,
        allowsFraction: false,
        tracksExpiry: false,
        costCents: 500,
        priceCents: 1250,
      }),
    );
    ok(call('inventory.entry', { id: uuid(), itemId: p.id, quantityMilli, unitCostCents: 500 }));
    return p;
  };
  const collar = product('X-1', 'Collar', 12000);
  const correa = product('Y-1', 'Correa', 30000);
  const plato = product('W-1', 'Plato', 30000);
  const ana = ok(call('customers.create', { name: 'Ana Ruiz', identity: null, creditLimitCents: 100000 }));
  const sell = (item, quantityMilli, payments, extra = {}) =>
    ok(
      call('sales.create', {
        id: uuid(),
        lines: [{ itemId: item.id, saleUnitId: null, quantityMilli, priceCents: 1250, discount: null }],
        totalDiscount: null,
        payments,
        cashReceivedCents: null,
        ...extra,
      }),
    ).sale;

  // 2026-11-15: el Collar queda en 10, la cantidad mínima justa. La venta del Plato se anula. Ana compra 2 correas a
  // crédito sin pagar nada y devuelve una: lo devuelto baja su deuda, no sale de la gaveta. La caja no se cierra.
  ok(call('cash.open', { id: uuid(), openingFundCents: 0 }));
  sell(collar, 2000, [{ method: 'cash', amountCents: 2500 }]);
  const voided = sell(plato, 1000, [{ method: 'cash', amountCents: 1250 }]);
  ok(call('sales.void', { id: uuid(), saleId: voided.id, reason: 'Se arrepintió' }));
  const credit = sell(correa, 2000, [], { credit: { customerId: ana.id, overLimitAccepted: false } });
  ok(
    call('sales.return', {
      id: uuid(),
      saleId: credit.id,
      reason: 'Sobró',
      lines: [{ saleLineId: credit.lines[0].id, quantityMilli: 1000 }],
    }),
  );
  const returns = rowsOf(c.report('descuentos-y-devoluciones', day('2026-11-15')), 'returns');
  assert.deepEqual(
    returns.map((r) => [r.refundCents, r.creditCents]),
    [[1250, 1250]],
  );

  // 2026-12-14: el día 15 es el primero de los 30 días que mira Por acabarse.
  await c.at('2026-12-14T15:00:00.000Z');
  const low = () => rowsOf(c.report('por-acabarse'), 'products').map((r) => [r.name, r.stockMilli, r.recentMilli]);
  assert.deepEqual(low(), [['Collar', 10000, 2000]]);
  const unsold = rowsOf(c.report('mas-vendidos', day('2026-12-14')), 'unsold');
  assert.deepEqual(
    unsold.map((r) => [r.name, r.lastSaleAt]),
    [
      ['Collar', '2026-11-15T15:00:00.000Z'],
      ['Correa', '2026-11-15T15:00:00.000Z'],
      ['Plato', null],
    ],
  );
  assert.deepEqual(
    rowsOf(c.report('cierre-de-caja', day('2026-11-15')), 'sessions').map((r) => r.state),
    ['Abierta desde otro día'],
  );

  // 2026-12-15: el día 15 ya quedó fuera.
  await c.at('2026-12-15T15:00:00.000Z');
  assert.deepEqual(low(), [['Collar', 10000, 0]]);
});
