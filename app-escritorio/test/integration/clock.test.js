import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeClock, loginReady, preparedDb } from './helpers.js';
import { CASH_CLOCK_BEHIND } from '../../src/renderer/js/shared/cash.js';

// Plan, Fase 13, fila Reloj: fecha adelantada, atrasada y cambio de hora manual. Los bordes de la medianoche de
// Honduras ya están en inventory.test.js (alertas) y cash.test.js (cierre y caja con el reloj atrasado).

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const uuid = () => crypto.randomUUID();
const HOUR = 60;
const DAY = 24 * HOUR;

// Sucursal a las 09:00 del 2026-11-15 en Honduras, con un producto que vence el 2026-11-17 y 100 en existencia.
async function shop(t) {
  const clock = fakeClock();
  const ctx = await preparedDb(t, { clock });
  const { password } = await loginReady(ctx.sessions, 'cajero');
  const call = (name, args) => ctx.api.call(name, args);
  const category = ok(call('categories.create', { name: 'Medicinas' }));
  const unit = ok(call('units.create', { name: 'pastilla' }));
  const product = ok(
    call('products.create', {
      code: 'MED-001',
      name: 'Meloxicam 15 mg',
      categoryId: category.id,
      unitId: unit.id,
      allowsFraction: false,
      tracksExpiry: true,
      costCents: 100,
      priceCents: 1000,
    }),
  );
  ok(call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 100_000, unitCostCents: 100, expiresOn: '2026-11-17' }));
  const customer = ok(call('customers.create', { name: 'Ana Castro', creditLimitCents: 1_000_000 }));
  const line = { itemId: product.id, saleUnitId: null, quantityMilli: 1000, priceCents: 1000, discount: null };
  const sell = (extra = {}) =>
    call('sales.create', {
      id: uuid(),
      lines: [line],
      totalDiscount: null,
      payments: [{ method: 'cash', amountCents: 1000 }],
      cashReceivedCents: null,
      ...extra,
    });
  const sellOnCredit = () => sell({ payments: [], credit: { customerId: customer.id, overLimitAccepted: false } });
  // Mueve el reloj de la computadora y vuelve a entrar, como haría el cajero después de cambiar la hora.
  const move = async (minutes) => {
    clock.advance(minutes);
    await ctx.sessions.login({ username: 'cajero', password });
  };
  const expiry = () => {
    const item = ok(call('inventory.get', { id: product.id }));
    return [item.expiryStatus, item.daysLeft];
  };
  return { ...ctx, clock, call, product, customer, sell, sellOnCredit, move, expiry };
}

const descending = (values) => values.every((v, i) => i === 0 || values[i - 1] >= v);
const ascending = (values) => descending([...values].reverse());

test('hora cambiada a mano hacia atrás el mismo día: listas por hora UTC y el cierre cuenta todo el día local', async (t) => {
  const c = await shop(t);
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 0 }));
  await c.move(6 * HOUR); // 15:00
  const late = ok(c.sell()).sale;
  const lateCredit = ok(c.sellOnCredit()).sale;
  // Alguien atrasa la hora de la computadora 4 horas: lo que sigue queda con una hora UTC anterior.
  await c.move(-4 * HOUR); // 11:00
  const early = ok(c.sell()).sale;
  c.clock.advance(1);
  const earlyCredit = ok(c.sellOnCredit()).sale;
  c.clock.advance(1);
  const payment = ok(
    c.call('credit.pay', { id: uuid(), customerId: c.customer.id, payments: [{ method: 'cash', amountCents: 500 }] }),
  ).payment;
  c.clock.advance(1);
  ok(c.call('inventory.adjust', { id: uuid(), itemId: c.product.id, quantityMilli: 2000, direction: 'out', reason: 'damaged' }));

  // Ventas registradas: por hora UTC, aunque el número diga otro orden de registro.
  const sales = ok(c.call('sales.list', { date: '2026-11-15' }));
  assert.deepEqual(
    sales.rows.map((r) => r.code),
    [lateCredit.code, late.code, earlyCredit.code, early.code],
  );
  assert.ok(descending(sales.rows.map((r) => r.createdAt)));
  assert.equal(sales.totals.activeCount, 4);

  // Historial del producto: por hora UTC y con el saldo acumulado en ese mismo orden.
  const kardex = ok(c.call('inventory.kardex', { itemId: c.product.id })).rows;
  assert.ok(descending(kardex.map((r) => r.createdAt)));
  assert.deepEqual(
    kardex.map((r) => [r.kind, r.qtyMilli, r.balanceMilli]),
    [
      ['sale', -1000, 94_000],
      ['sale', -1000, 95_000],
      ['adjustment', -2000, 96_000],
      ['sale', -1000, 98_000],
      ['sale', -1000, 99_000],
      ['entry', 100_000, 100_000],
    ],
  );

  // Historial del cliente: el abono de las 11:02 queda antes de la compra de las 15:00, y el saldo sigue ese orden.
  const history = ok(c.call('customers.history', { customerId: c.customer.id })).rows;
  assert.ok(descending(history.map((r) => r.createdAt)));
  assert.deepEqual(
    history.map((r) => [r.kind, r.code, r.balanceAfterCents]),
    [
      ['credit_sale', lateCredit.code, 1500],
      ['payment', payment.code, 500],
      ['credit_sale', earlyCredit.code, 1000],
    ],
  );

  // El cierre es por la fecha local: cuenta las cuatro ventas, sin importar el orden en que se registraron.
  const closed = ok(c.call('cash.close', { id: uuid(), countedCashCents: 2500 })).session;
  assert.deepEqual([closed.businessDate, closed.summary.sales.count, closed.closing.differenceCents], ['2026-11-15', 4, 0]);

  await loginReady(c.sessions, 'administrador');
  // Los reportes van de lo más viejo a lo más nuevo por hora UTC: el abono de las 11:02 antes de la compra de las 15:00.
  const owed = ok(c.call('reports.get', { key: 'cuentas-por-cobrar', period: { mode: 'day', date: '2026-11-15' } }));
  const movements = owed.sections.find((s) => s.key === 'movements').rows;
  assert.deepEqual(
    movements.map((r) => r.code),
    [earlyCredit.code, payment.code, lateCredit.code],
  );
  assert.ok(ascending(movements.map((r) => r.createdAt)));
  const audit = ok(c.call('audit.list', { pageSize: 50 })).rows;
  assert.ok(descending(audit.map((r) => r.occurredAt)));
  assert.deepEqual(c.logged, []);
});

test('hora cambiada a mano que cruza la medianoche UTC: cierre, ventas del día y alertas siguen la fecha de Honduras', async (t) => {
  const c = await shop(t);
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 0 }));
  const morning = ok(c.sell()).sale;
  // Alguien adelanta la hora a las 18:30 del 15, que en UTC ya es el 16.
  await c.move(9 * HOUR + 30);
  assert.equal(c.clock.now().toISOString(), '2026-11-16T00:30:00.000Z');
  const evening = ok(c.sell()).sale;
  assert.deepEqual(c.expiry(), ['red', 2]);
  const status = ok(c.call('cash.status'));
  assert.deepEqual([status.today, status.state], ['2026-11-15', 'open']);
  assert.deepEqual(
    ok(c.call('sales.list', { date: '2026-11-15' })).rows.map((r) => r.code),
    [evening.code, morning.code],
  );
  const closed = ok(c.call('cash.close', { id: uuid(), countedCashCents: 2000 })).session;
  assert.deepEqual([closed.businessDate, closed.summary.sales.count, closed.closing.differenceCents], ['2026-11-15', 2, 0]);

  // A las 00:30 del 16 en Honduras: otro día de caja y un día menos para el vencimiento.
  await c.move(6 * HOUR);
  assert.deepEqual(c.expiry(), ['red', 1]);
  assert.deepEqual([ok(c.call('cash.status')).today, ok(c.call('cash.status')).state], ['2026-11-16', 'none']);
  await loginReady(c.sessions, 'administrador');
  const report = (date) => ok(c.call('reports.get', { key: 'ventas', period: { mode: 'day', date } })).sections[0].rows;
  assert.deepEqual(
    report('2026-11-15').map((r) => r.qtyMilli),
    [2000],
  );
  assert.deepEqual(report('2026-11-16'), []);
  assert.deepEqual(c.logged, []);
});

test('reloj adelantado tres días y corregido: las alertas vuelven a la fecha real y los registros siguen por UTC', async (t) => {
  const c = await shop(t);
  assert.deepEqual(c.expiry(), ['red', 2]);
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 0 }));
  ok(c.sell());
  ok(c.call('cash.close', { id: uuid(), countedCashCents: 1000 }));

  // La computadora amanece con el 2026-11-18: el lote cuenta como vencido y la caja es la del 18.
  await c.move(3 * DAY);
  assert.deepEqual(c.expiry(), ['expired', -1]);
  assert.equal(ok(c.call('inventory.summary', {})).expired, 1);
  assert.equal(ok(c.call('cash.open', { id: uuid(), openingFundCents: 0 })).session.businessDate, '2026-11-18');
  const ahead = ok(c.sell()).sale;

  // Se corrige a las 10:00 del 15: las alertas usan otra vez la fecha local real.
  await c.move(-3 * DAY + HOUR);
  assert.deepEqual(c.expiry(), ['red', 2]);
  assert.equal(ok(c.call('inventory.summary', {})).expired, 0);
  // La caja del 18 manda a revisar la fecha y no deja vender (cash.test.js cubre cada operación).
  const status = ok(c.call('cash.status'));
  assert.deepEqual([status.today, status.state, status.session.businessDate], ['2026-11-15', 'clock', '2026-11-18']);
  assert.equal(c.sell().code, CASH_CLOCK_BEHIND);
  // Lo que no pasa por la caja se sigue registrando, con su hora UTC real.
  ok(c.call('inventory.adjust', { id: uuid(), itemId: c.product.id, quantityMilli: 1000, direction: 'out', reason: 'damaged' }));

  // Cada lista ordena por la hora UTC guardada: lo registrado con el reloj adelantado queda arriba.
  const sales = ok(c.call('sales.list', {})).rows;
  assert.equal(sales[0].code, ahead.code);
  assert.deepEqual(
    ok(c.call('sales.list', { date: '2026-11-18' })).rows.map((r) => r.code),
    [ahead.code],
  );
  assert.equal(ok(c.call('sales.list', { date: '2026-11-15' })).rows.length, 1);
  const kardex = ok(c.call('inventory.kardex', { itemId: c.product.id })).rows;
  assert.deepEqual(
    kardex.map((r) => [r.kind, r.balanceMilli]),
    [
      ['sale', 97_000],
      ['adjustment', 98_000],
      ['sale', 99_000],
      ['entry', 100_000],
    ],
  );
  await loginReady(c.sessions, 'administrador');
  const audit = ok(c.call('audit.list', { pageSize: 50 })).rows;
  assert.ok(descending(audit.map((r) => r.occurredAt)));
  assert.ok(audit[0].occurredAt.startsWith('2026-11-18'));

  // Al llegar el 18 de verdad, se cierra esa caja y todo sigue normal.
  await c.move(3 * DAY);
  assert.equal(ok(c.call('cash.status')).state, 'open');
  assert.deepEqual(c.logged, []);
});
