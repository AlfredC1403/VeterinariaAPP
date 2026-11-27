// Conjunto fijo de datos de los reportes, con los totales calculados a mano en los comentarios. Lo usan las pruebas de
// los reportes en pantalla y las de la descarga en PDF y Excel.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, preparedDb } from '../helpers.js';
import { buildReport } from '../../../src/main/reports.js';

export const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
export const uuid = () => crypto.randomUUID();
export const day = (date) => ({ mode: 'day', date });
export const range = (from, to) => ({ mode: 'range', from, to });
export const value = (report, label) => {
  const item = report.summary.find((s) => s.label === label);
  assert.ok(item, `sin "${label}" en ${report.key}: ${report.summary.map((s) => s.label).join(' | ')}`);
  return item.value;
};
export const sectionOf = (report, key) => report.sections.find((s) => s.key === key);
export const rowsOf = (report, key) => sectionOf(report, key).rows;

// Datos fijos con los totales calculados a mano en los comentarios. El reloj empieza el 2026-11-15 a las 09:00 en
// Honduras (15:00 UTC); cada paso pone la hora con at(), en UTC.
export async function shop(t, options = {}) {
  const ctx = await preparedDb(t, options);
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

export async function seeded(t, options = {}) {
  const c = await shop(t, options);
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
