import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { auditRows, loginReady, PASSWORDS, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';
import { CASH_DAY_CLOSED, CASH_NOT_OPEN, CASH_STALE } from '../../src/renderer/js/shared/cash.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const fails = (response, field, message) => {
  assert.equal(response.ok, false);
  assert.deepEqual([response.field, response.message], [field, message]);
};
const code = (response) => {
  assert.equal(response.ok, false);
  return response.code;
};
const uuid = () => crypto.randomUUID();
const REPEATED = 'Esta operación de caja ya se registró con otros datos. Volver a abrir Caja para ver su estado.';

// El reloj empieza el 2026-11-15 a las 09:00 en Honduras. Fondo fijo de L 1,000.00.
async function shop(t, { username = 'cajero' } = {}) {
  const ctx = await preparedDb(t);
  ctx.db.prepare('UPDATE branch_settings SET fixed_fund_cents = 100000').run();
  let password = (await loginReady(ctx.sessions, username)).password;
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
      tracksExpiry: false,
      costCents: 100,
      priceCents: 10000,
    }),
  );
  ok(call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 100000, unitCostCents: 100 }));
  const consulta = ok(call('services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 }));
  const pills = (qty) => ({ itemId: product.id, saleUnitId: null, quantityMilli: qty * 1000, priceCents: 10000, discount: null });
  const sell = (lines, payments, extra = {}) =>
    call('sales.create', { id: uuid(), lines, totalDiscount: null, payments, cashReceivedCents: null, ...extra });
  const open = (openingFundCents = 100000, id = uuid()) => call('cash.open', { id, openingFundCents });
  const status = () => ok(call('cash.status'));
  // Adelanta el reloj y vuelve a entrar: la sesión se cierra por inactividad.
  const later = async (minutes) => {
    ctx.clock.advance(minutes);
    await ctx.sessions.login({ username, password });
  };
  const switchTo = async (name) => {
    username = name;
    password = (await loginReady(ctx.sessions, name)).password;
  };
  return { ...ctx, call, product, consulta, pills, sell, open, status, later, switchTo };
}

test('sin caja abierta no se vende, no se abona, no se devuelve, no se anula ni se saca efectivo', async (t) => {
  const c = await shop(t);
  assert.deepEqual([c.status().state, c.status().fixedFundCents, c.status().session], ['none', 100000, null]);
  assert.equal(code(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }])), CASH_NOT_OPEN);
  assert.equal(code(c.call('cash.withdraw', { id: uuid(), amountCents: 100, reason: 'x' })), CASH_NOT_OPEN);
  assert.equal(code(c.call('cash.close', { id: uuid(), countedCashCents: 0 })), CASH_NOT_OPEN);
  const customer = ok(c.call('customers.create', { name: 'Juan', creditLimitCents: 100000 }));
  assert.equal(
    code(c.call('credit.pay', { id: uuid(), customerId: customer.id, payments: [{ method: 'cash', amountCents: 1 }] })),
    CASH_NOT_OPEN,
  );

  const id = uuid();
  const { session } = ok(c.open(100000, id));
  assert.deepEqual(
    [session.businessDate, session.state, session.openingFundCents, session.summary.expectedCashCents],
    ['2026-11-15', 'open', 100000, 100000],
  );
  // Un doble Enter con el mismo id no abre otra; con otro fondo se rechaza.
  assert.equal(ok(c.open(100000, id)).duplicate, true);
  fails(c.open(5000, id), null, REPEATED);
  fails(c.open(), null, 'La caja de hoy ya está abierta.');
  assert.equal(c.db.prepare('SELECT count(*) FROM cash_sessions').pluck().get(), 1);

  const sale = ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }])).sale;
  assert.equal(c.db.prepare('SELECT cash_session_id FROM sales WHERE id = ?').pluck().get(sale.id), session.id);
  const opened = auditRows(c.db).find((r) => r.action === 'cash_opened');
  assert.deepEqual(JSON.parse(opened.after_value), { businessDate: '2026-11-15', openingFundCents: 100000 });
});

test('el fondo de apertura se revisa: vacío, negativo, decimal o distinto del fondo fijo', async (t) => {
  const c = await shop(t);
  fails(c.open(null), 'openingFundCents', 'Ingresar el fondo con que se abre la caja.');
  fails(c.open(-1), 'openingFundCents', 'El monto no puede ser negativo.');
  assert.equal(c.open(10.5).ok, false);
  // Contar otro fondo se permite y queda en la auditoría junto al fondo fijo de la configuración.
  const { session } = ok(c.open(95050));
  assert.deepEqual([session.openingFundCents, session.fixedFundCents], [95050, 100000]);
  const row = auditRows(c.db).find((r) => r.action === 'cash_opened');
  assert.equal(
    auditDetail({ action: row.action, entity: row.entity, after: JSON.parse(row.after_value) }),
    'Caja del día: 2026-11-15. Fondo de apertura: L 950.50. Fondo fijo de la configuración: L 1,000.00',
  );
});

test('el día completo: ventas mixtas, crédito con abono, devoluciones, anulación y gasto cuadran al centavo', async (t) => {
  const c = await shop(t);
  ok(c.open());
  ok(c.sell([c.pills(2)], [{ method: 'cash', amountCents: 20000 }], { cashReceivedCents: 50000 }));
  const s1 = c.db.prepare('SELECT id FROM sales ORDER BY number DESC').pluck().get();
  ok(
    c.sell(
      [{ itemId: c.consulta.id, saleUnitId: null, quantityMilli: 1000, priceCents: 30000, discount: null }, c.pills(1)],
      [
        { method: 'cash', amountCents: 15050 },
        { method: 'transfer', amountCents: 20000 },
        { method: 'card', amountCents: 4950 },
      ],
    ),
  );
  const customer = ok(c.call('customers.create', { name: 'Juan Pérez', creditLimitCents: 100000 }));
  const s3 = ok(
    c.sell([c.pills(3)], [{ method: 'cash', amountCents: 5000 }], { credit: { customerId: customer.id, overLimitAccepted: false } }),
  ).sale;
  const s4 = ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }])).sale;
  ok(c.call('sales.void', { id: uuid(), saleId: s4.id, reason: 'Se marcó de más' }));
  ok(
    c.call('credit.pay', {
      id: uuid(),
      customerId: customer.id,
      payments: [
        { method: 'cash', amountCents: 7025 },
        { method: 'transfer', amountCents: 4975 },
      ],
    }),
  );
  const s1Line = c.db.prepare('SELECT id FROM sale_lines WHERE sale_id = ?').pluck().get(s1);
  ok(c.call('sales.return', { id: uuid(), saleId: s1, reason: 'No le sirvió', lines: [{ saleLineId: s1Line, quantityMilli: 1000 }] }));
  // Lo devuelto de la venta a crédito baja lo que debe: no sale efectivo.
  ok(c.call('sales.return', { id: uuid(), saleId: s3.id, reason: 'Dañado', lines: [{ saleLineId: s3.lines[0].id, quantityMilli: 1000 }] }));
  ok(c.call('cash.withdraw', { id: uuid(), amountCents: 2575, reason: 'Gasolina de la moto' }));

  const summary = c.status().session.summary;
  assert.deepEqual(summary, {
    businessDate: '2026-11-15',
    openingFundCents: 100000,
    sales: { count: 3, totalCents: 90000, creditCents: 25000, byMethod: { cash: 40050, transfer: 20000, card: 4950 } },
    voidedSales: { count: 1, totalCents: 10000 },
    creditPayments: { count: 1, totalCents: 12000, byMethod: { cash: 7025, transfer: 4975, card: 0 } },
    earlierVoids: { count: 0, byMethod: { cash: 0, transfer: 0, card: 0 } },
    returns: { count: 2, totalCents: 20000, creditCents: 10000, cashCents: 10000 },
    withdrawals: { count: 1, totalCents: 2575 },
    // 1,000.00 + 400.50 de ventas + 70.25 del abono - 100.00 devuelto - 25.75 de gasolina.
    expectedCashCents: 134500,
  });

  const closed = ok(c.call('cash.close', { id: uuid(), countedCashCents: 134500 })).session;
  assert.deepEqual([closed.state, closed.closing.differenceCents, closed.reopenable], ['closed', 0, true]);
  assert.deepEqual(closed.summary, summary);
  const row = auditRows(c.db).find((r) => r.action === 'cash_closed');
  assert.equal(
    auditDetail({ action: row.action, entity: row.entity, after: JSON.parse(row.after_value) }),
    'Caja del día: 2026-11-15. Efectivo esperado: L 1,345.00. Efectivo contado: L 1,345.00. Diferencia: Cuadra',
  );
  // Con la caja de hoy cerrada ya no se vende.
  assert.equal(code(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }])), CASH_DAY_CLOSED);
  assert.equal(code(c.open()), CASH_DAY_CLOSED);
});

test('cierre con faltante y con sobrante, con su nota', async (t) => {
  const c = await shop(t);
  ok(c.open(50000));
  ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]));
  fails(c.call('cash.close', { id: uuid(), countedCashCents: null }), 'countedCashCents', 'Ingresar el efectivo contado en la gaveta.');
  fails(c.call('cash.close', { id: uuid(), countedCashCents: 1, note: 'x'.repeat(301) }), 'note', 'La nota admite hasta 300 caracteres.');
  const short = ok(c.call('cash.close', { id: uuid(), countedCashCents: 59990, note: '  Faltó   un billete ' })).session.closing;
  assert.deepEqual(
    [short.expectedCashCents, short.countedCashCents, short.differenceCents, short.note],
    [60000, 59990, -10, 'Faltó un billete'],
  );

  const reopened = ok(c.call('cash.reopen', { id: uuid(), sessionId: c.status().session.id, reason: 'Se volvió a contar' }));
  assert.equal(reopened.session.state, 'open');
  const over = ok(c.call('cash.close', { id: uuid(), countedCashCents: 60025 })).session;
  assert.deepEqual([over.closing.differenceCents, over.closings.length, over.closings[0].reopening.reason], [25, 2, 'Se volvió a contar']);
  const details = auditRows(c.db)
    .filter((r) => r.action === 'cash_closed')
    .map((r) => auditDetail({ action: r.action, entity: r.entity, after: JSON.parse(r.after_value) }));
  assert.match(details[0], /Diferencia: Faltan L 0\.10\. Nota: Faltó un billete$/);
  assert.match(details[1], /Diferencia: Sobran L 0\.25$/);
});

test('venta a las 11:58 PM y cierre a las 12:05 AM: la venta entra al cierre del día en que se abrió', async (t) => {
  const c = await shop(t);
  ok(c.open());
  await c.later(60 * 14 + 58); // 23:58 del 15 en Honduras.
  ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]));
  await c.later(7); // 00:05 del 16.
  assert.equal(c.status().state, 'stale');
  const closed = ok(c.call('cash.close', { id: uuid(), countedCashCents: 110000 })).session;
  assert.deepEqual([closed.businessDate, closed.summary.sales.count, closed.closing.differenceCents], ['2026-11-15', 1, 0]);
  // Ahora toca abrir la del 16.
  assert.equal(c.status().state, 'none');
  assert.equal(ok(c.open()).session.businessDate, '2026-11-16');
});

test('caja de ayer sin cerrar: hay que cerrarla antes de vender o abrir la de hoy', async (t) => {
  const c = await shop(t);
  ok(c.open());
  ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]));
  await c.later(60 * 24);
  const status = c.status();
  assert.deepEqual([status.today, status.state, status.session.businessDate], ['2026-11-16', 'stale', '2026-11-15']);
  const sale = c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]);
  assert.deepEqual(
    [sale.code, sale.message],
    [CASH_STALE, 'La caja del 2026-11-15 sigue abierta. Cerrarla en Caja antes de abrir la de hoy.'],
  );
  assert.equal(code(c.open()), CASH_STALE);
  assert.equal(code(c.call('cash.withdraw', { id: uuid(), amountCents: 100, reason: 'x' })), CASH_STALE);
  ok(c.call('cash.close', { id: uuid(), countedCashCents: 110000 }));
  ok(c.open());
  ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]));
  const list = ok(c.call('cash.list', { pageSize: 10 }));
  assert.deepEqual(
    list.rows.map((r) => [r.businessDate, r.state, r.differenceCents]),
    [
      ['2026-11-16', 'open', null],
      ['2026-11-15', 'closed', 0],
    ],
  );
});

test('reabrir: el cajero y el administrador, con motivo y auditoría; solo el último cierre', async (t) => {
  const c = await shop(t);
  const first = ok(c.open()).session;
  fails(
    c.call('cash.reopen', { id: uuid(), sessionId: first.id, reason: 'x' }),
    null,
    'Esta caja no está cerrada: no hay cierre que reabrir.',
  );
  ok(c.call('cash.close', { id: uuid(), countedCashCents: 100000 }));
  fails(c.call('cash.reopen', { id: uuid(), sessionId: first.id, reason: '  ' }), 'reason', 'Escribir el motivo de la reapertura.');
  const reopenId = uuid();
  const reopened = ok(c.call('cash.reopen', { id: reopenId, sessionId: first.id, reason: 'Llegó un cliente' })).session;
  assert.equal(reopened.state, 'open');
  assert.equal(ok(c.call('cash.reopen', { id: reopenId, sessionId: first.id, reason: 'Llegó un cliente' })).duplicate, true);
  ok(c.sell([c.pills(1)], [{ method: 'cash', amountCents: 10000 }]));
  const second = ok(c.call('cash.close', { id: uuid(), countedCashCents: 110000 })).session;
  assert.deepEqual([second.closings.length, second.closing.expectedCashCents], [2, 110000]);
  const row = auditRows(c.db).find((r) => r.action === 'cash_reopened');
  assert.equal(
    auditDetail({ action: row.action, entity: row.entity, before: JSON.parse(row.before_value), after: JSON.parse(row.after_value) }),
    'Caja del día: 2026-11-15. Efectivo esperado: L 1,000.00. Efectivo contado: L 1,000.00. Diferencia: Cuadra. Motivo: Llegó un cliente',
  );

  // El día siguiente, la caja del 15 ya no se reabre.
  await c.later(60 * 24);
  await c.switchTo('administrador');
  ok(c.open());
  const today = c.status().session;
  ok(c.call('cash.close', { id: uuid(), countedCashCents: 100000 }));
  fails(
    c.call('cash.reopen', { id: uuid(), sessionId: first.id, reason: 'x' }),
    null,
    'Solo se puede reabrir el cierre de la última caja.',
  );
  ok(c.call('cash.reopen', { id: uuid(), sessionId: today.id, reason: 'Revisar el conteo' }));
  fails(c.call('cash.reopen', { id: uuid(), sessionId: 'no-existe', reason: 'x' }), null, 'No se encontró la caja. Volver a Caja.');
});

test('salidas para gastos: monto y motivo, no pasan el efectivo de la caja y se anulan mientras está abierta', async (t) => {
  const c = await shop(t);
  ok(c.open(10000));
  fails(c.call('cash.withdraw', { id: uuid(), amountCents: null, reason: 'x' }), 'amountCents', 'Ingresar el monto de la salida.');
  fails(c.call('cash.withdraw', { id: uuid(), amountCents: 0, reason: 'x' }), 'amountCents', 'El monto tiene que ser mayor que 0.');
  fails(c.call('cash.withdraw', { id: uuid(), amountCents: 100, reason: '' }), 'reason', 'Escribir el motivo de la salida.');
  fails(
    c.call('cash.withdraw', { id: uuid(), amountCents: 10001, reason: 'Agua' }),
    'amountCents',
    'La salida pasa el efectivo que debería haber en la caja (L 100.00). Revisar el monto.',
  );
  const id = uuid();
  const session = ok(c.call('cash.withdraw', { id, amountCents: 3333, reason: 'Agua' })).session;
  assert.equal(session.summary.expectedCashCents, 6667);
  assert.equal(ok(c.call('cash.withdraw', { id, amountCents: 3333, reason: 'Agua' })).duplicate, true);
  fails(c.call('cash.withdraw', { id, amountCents: 1, reason: 'Agua' }), null, REPEATED);
  const [withdrawal] = session.withdrawals;
  assert.deepEqual([withdrawal.amountCents, withdrawal.reason, withdrawal.void], [3333, 'Agua', null]);

  fails(
    c.call('cash.voidWithdrawal', { id: uuid(), withdrawalId: withdrawal.id, reason: '' }),
    'reason',
    'Escribir el motivo de la anulación.',
  );
  const voided = ok(c.call('cash.voidWithdrawal', { id: uuid(), withdrawalId: withdrawal.id, reason: 'Era otro monto' })).session;
  assert.deepEqual(
    [voided.summary.expectedCashCents, voided.summary.withdrawals.count, voided.withdrawals[0].void.reason],
    [10000, 0, 'Era otro monto'],
  );
  fails(c.call('cash.voidWithdrawal', { id: uuid(), withdrawalId: withdrawal.id, reason: 'x' }), null, 'Esta salida ya está anulada.');
  fails(c.call('cash.voidWithdrawal', { id: uuid(), withdrawalId: 'otra', reason: 'x' }), null, 'No se encontró la salida. Volver a Caja.');

  const other = ok(c.call('cash.withdraw', { id: uuid(), amountCents: 100, reason: 'Café' })).session.withdrawals.find(
    (w) => w.reason === 'Café',
  );
  ok(c.call('cash.close', { id: uuid(), countedCashCents: 9900 }));
  fails(
    c.call('cash.voidWithdrawal', { id: uuid(), withdrawalId: other.id, reason: 'x' }),
    null,
    'La caja de esta salida ya se cerró. Una salida solo se anula con su caja abierta.',
  );
  const actions = auditRows(c.db).map((r) => r.action);
  assert.deepEqual(
    actions.filter((a) => a.startsWith('cash_withdrawal')),
    ['cash_withdrawal', 'cash_withdrawal_voided', 'cash_withdrawal'],
  );
});

test('anular hoy una venta o un abono de ayer devuelve su dinero en la caja de hoy; el cierre de ayer no cambia', async (t) => {
  const c = await shop(t);
  ok(c.open());
  const sale = ok(
    c.sell(
      [c.pills(2)],
      [
        { method: 'cash', amountCents: 15000 },
        { method: 'card', amountCents: 5000 },
      ],
    ),
  ).sale;
  const customer = ok(c.call('customers.create', { name: 'Ana', creditLimitCents: 100000 }));
  ok(c.sell([c.pills(1)], [], { credit: { customerId: customer.id, overLimitAccepted: false } }));
  const payment = ok(
    c.call('credit.pay', { id: uuid(), customerId: customer.id, payments: [{ method: 'cash', amountCents: 4000 }] }),
  ).payment;
  const yesterday = ok(c.call('cash.close', { id: uuid(), countedCashCents: 119000 })).session;
  await c.later(60 * 24);
  ok(c.open());
  ok(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'Error' }));
  ok(c.call('credit.voidPayment', { id: uuid(), paymentId: payment.id, reason: 'Error' }));
  const today = c.status().session.summary;
  assert.deepEqual(today.earlierVoids, { count: 2, byMethod: { cash: 19000, transfer: 0, card: 5000 } });
  assert.deepEqual([today.sales.count, today.voidedSales.count, today.expectedCashCents], [0, 0, 100000 - 19000]);
  assert.deepEqual(ok(c.call('cash.get', { id: yesterday.id })).summary, yesterday.summary);
});

test('una venta o un abono anulado en su misma caja no cuenta en el cierre', async (t) => {
  const c = await shop(t);
  ok(c.open());
  const customer = ok(c.call('customers.create', { name: 'Ana', creditLimitCents: 100000 }));
  ok(c.sell([c.pills(1)], [], { credit: { customerId: customer.id, overLimitAccepted: false } }));
  const payment = ok(
    c.call('credit.pay', { id: uuid(), customerId: customer.id, payments: [{ method: 'card', amountCents: 4000 }] }),
  ).payment;
  ok(c.call('credit.voidPayment', { id: uuid(), paymentId: payment.id, reason: 'Error' }));
  const summary = c.status().session.summary;
  assert.deepEqual([summary.creditPayments.count, summary.earlierVoids.count, summary.sales.creditCents], [0, 0, 10000]);
});

test('reintentos del cierre con otros datos se rechazan, y lo repetido no cierra dos veces', async (t) => {
  const c = await shop(t);
  ok(c.open());
  const id = uuid();
  ok(c.call('cash.close', { id, countedCashCents: 100000 }));
  assert.equal(ok(c.call('cash.close', { id, countedCashCents: 100000 })).duplicate, true);
  fails(c.call('cash.close', { id, countedCashCents: 1 }), null, REPEATED);
  fails(c.call('cash.close', { id: uuid(), countedCashCents: 1 }), null, 'La caja de hoy ya está cerrada.');
  assert.equal(c.call('cash.close', { id: uuid(), countedCashCents: 1, note: 5 }).ok, false);
  assert.throws(() => c.db.prepare('DELETE FROM cash_sessions').run(), /no se pueden borrar/);
  assert.throws(() => c.db.prepare('UPDATE cash_closings SET counted_cash_cents = 0').run(), /no se pueden cambiar/);
  const session = c.status().session.id;
  assert.throws(
    () =>
      c.db
        .prepare(
          "INSERT INTO cash_closings (id, session_id, counted_cash_cents, expected_cash_cents, summary, user_id, created_at) VALUES (?, ?, 0, 0, '{}', 1, 'x')",
        )
        .run(uuid(), session),
    /ya está cerrada/,
  );
});

test('el superadmin consulta la caja pero no la abre, no saca efectivo, no la cierra ni la reabre', async (t) => {
  const c = await shop(t);
  ok(c.open());
  const id = c.status().session.id;
  await loginReady(c.sessions, 'moises', PASSWORDS.superadmin);
  assert.equal(ok(c.call('cash.status')).state, 'open');
  assert.equal(ok(c.call('cash.get', { id })).id, id);
  assert.equal(ok(c.call('cash.list', {})).total, 1);
  for (const [name, args] of [
    ['cash.open', { id: uuid(), openingFundCents: 0 }],
    ['cash.withdraw', { id: uuid(), amountCents: 1, reason: 'x' }],
    ['cash.voidWithdrawal', { id: uuid(), withdrawalId: uuid(), reason: 'x' }],
    ['cash.close', { id: uuid(), countedCashCents: 0 }],
    ['cash.reopen', { id: uuid(), sessionId: id, reason: 'x' }],
  ]) {
    assert.equal(c.call(name, args).message, FORBIDDEN, name);
  }
  fails(c.call('cash.get', { id: 'x' }), null, 'No se encontró la caja. Volver a Caja.');
});

test('la lista de cajas va de la más reciente a la más antigua, con paginación', async (t) => {
  const c = await shop(t);
  for (let day = 0; day < 12; day += 1) {
    ok(c.open());
    ok(c.call('cash.close', { id: uuid(), countedCashCents: 100000 + day }));
    await c.later(60 * 24);
  }
  const page = ok(c.call('cash.list', { page: 2, pageSize: 10 }));
  assert.deepEqual([page.total, page.page, page.rows.length], [12, 2, 2]);
  assert.deepEqual(
    page.rows.map((r) => [r.businessDate, r.differenceCents]),
    [
      ['2026-11-16', 1],
      ['2026-11-15', 0],
    ],
  );
});
