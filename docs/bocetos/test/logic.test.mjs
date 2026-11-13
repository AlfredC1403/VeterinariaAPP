// Reglas de la venta en los bocetos: dinero en centavos y cantidades en milésimas (RD-26).
// Cada prueba parte de los datos de ejemplo originales: beforeEach restaura el estado que las pantallas comparten.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, cashWithdrawals, closings, creditPayments, inDays, items, sales, settings } from '../src/data.js';
import {
  cashSummary,
  customerBalance,
  daySummary,
  discountFor,
  discountShares,
  lineNet,
  lineTotal,
  refundFor,
  saleCredit,
  saleTotal,
  store,
} from '../src/store.js';
import {
  CASH_CLOSED,
  VOID_WITH_RETURNS,
  baseCost,
  closeCash,
  consume,
  openCash,
  registerCreditPayment,
  registerReturn,
  registerSale,
  registerWithdrawal,
  voidSale,
} from '../src/actions.js';
import { REPORTS, groupByItem, soldLines } from '../src/screens/reports.js';
import { alertCounts } from '../src/screens/home.js';
import { initialTheme } from '../src/theme.js';

const shared = { items, sales, creditPayments, cashWithdrawals, closings };
const snapshot = structuredClone({ ...shared, store });

beforeEach(() => {
  for (const [key, list] of Object.entries(shared)) list.splice(0, list.length, ...structuredClone(snapshot[key]));
  for (const key of Object.keys(store)) delete store[key];
  Object.assign(store, structuredClone(snapshot.store));
});

const item = (id) => items.find((i) => i.id === id);
const stock = (id) => item(id).lots.reduce((s, l) => s + l.qty, 0);
const saleNumber = (number) => sales.find((s) => s.number === number);
const today = { from: TODAY, to: TODAY };

// Venta de contado en efectivo, ya con la caja abierta.
function cashSale(lines, totalDiscount = 0) {
  const sale = { lines, totalDiscount };
  const total = saleTotal(sale);
  return registerSale({ ...sale, payments: [{ method: 'Efectivo', amount: total }], customerId: null, credit: 0 });
}

test('lineTotal multiplica precio por cantidad fraccionada y redondea al centavo', () => {
  assert.equal(lineTotal({ price: 18500, qty: 2000, discount: 0 }), 37000);
  assert.equal(lineTotal({ price: 1999, qty: 1500, discount: 0 }), 2999); // 29.985 sube a 29.99
  assert.equal(lineTotal({ price: 1999, qty: 333, discount: 0 }), 666); // 6.65667 sube a 6.66
  assert.equal(lineTotal({ price: 50000, qty: 1000, discount: 2550 }), 47450);
});

test('saleTotal resta el descuento al total', () => {
  const sale = {
    lines: [
      { price: 18500, qty: 1000, discount: 0 },
      { price: 50000, qty: 1000, discount: 5000 },
    ],
    totalDiscount: 1050,
  };
  assert.equal(saleTotal(sale), 18500 + 45000 - 1050);
});

test('discountFor recalcula un porcentaje sobre la base nueva y limita un monto fijo', () => {
  assert.equal(discountFor(18500, 1250, 0), 2313); // 12.5 % de 185.00 = 23.125, sube a 23.13
  assert.equal(discountFor(37000, 1250, 2313), 4625); // con 2 frascos: 46.25, no 23.13
  assert.equal(discountFor(8000, 5000, 0), 4000);
  assert.equal(discountFor(8000, null, 2500), 2500);
  assert.equal(discountFor(1800, null, 2500), 1800);
});

test('discountShares reparte el descuento al total y las partes suman exacto', () => {
  const sale = {
    lines: [
      { price: 1000, qty: 1000, discount: 0 },
      { price: 2000, qty: 1000, discount: 0 },
      { price: 3001, qty: 1000, discount: 0 },
    ],
    totalDiscount: 1000,
  };
  // 166.64, 333.28 y 500.08 centavos: el centavo que sobra va a la primera, que tiene la fracción mayor.
  assert.deepEqual(discountShares(sale), [167, 333, 500]);
  assert.equal(lineNet(sale, 0) + lineNet(sale, 1) + lineNet(sale, 2), saleTotal(sale));
  assert.deepEqual(discountShares({ lines: sale.lines, totalDiscount: 0 }), [0, 0, 0]);
});

test('refundFor en varias devoluciones parciales suma lo mismo que una sola', () => {
  const sale = { lines: [{ price: 1001, qty: 3000, discount: 2002 }], totalDiscount: 0 }; // neto 10.01 por 3
  const parts = [];
  for (let i = 0; i < 3; i += 1) {
    parts.push(refundFor(sale, 0, 1000));
    sale.lines[0].returned = (sale.lines[0].returned ?? 0) + 1000;
  }
  assert.deepEqual(parts, [334, 333, 334]);
  assert.equal(
    parts.reduce((a, b) => a + b, 0),
    1001,
  );
});

test('consume rebaja primero el lote que vence antes y cuenta lo que falta', () => {
  const p1 = item('p1');
  const before = p1.lots.map((l) => l.qty);
  const total = before.reduce((a, b) => a + b, 0);
  assert.deepEqual(consume(p1, 2500), { withoutStock: 0 });
  assert.deepEqual(
    p1.lots.map((l) => l.qty),
    [before[0] - 2000, before[1] - 500, before[2]],
  );
  assert.deepEqual(consume(p1, total), { withoutStock: 2500 });
  assert.ok(p1.lots.every((l) => l.qty === 0));
});

test('registerSale numera y rebaja la existencia; voidSale la devuelve y conserva la venta', () => {
  const before = stock('p3');
  const next = store.nextSale;
  const sale = registerSale({
    lines: [
      { itemId: 'p3', unitKey: 'dosis', qty: 2000, price: 32000, discount: 0 },
      { itemId: 's1', qty: 1000, price: 50000, discount: 0 },
    ],
    totalDiscount: 0,
    payments: [{ method: 'Efectivo', amount: 114000 }],
    customerId: null,
    credit: 0,
  });
  assert.equal(sale.number, `P-${String(next).padStart(6, '0')}`);
  assert.equal(sale.change, 0, 'sin efectivo recibido no hay cambio');
  assert.equal(stock('p3'), before - 2000);
  voidSale(sale, 'Prueba');
  assert.equal(stock('p3'), before);
  assert.equal(sale.status, 'anulada');
  assert.equal(sale.voidReason, 'Prueba');
  assert.ok(sales.includes(sale), 'la venta anulada no se borra');
});

test('cashSummary suma fondo y efectivo del día, y resta salidas; una venta anulada no cuenta', () => {
  openCash();
  assert.equal(store.cash.fund, settings.cashFund);
  assert.equal(cashSummary().expected, 100000);
  registerSale({
    lines: [{ itemId: 's1', qty: 1000, price: 50000, discount: 0 }],
    totalDiscount: 0,
    payments: [
      { method: 'Efectivo', amount: 30000 },
      { method: 'Tarjeta', amount: 20000 },
    ],
    customerId: null,
    credit: 0,
  });
  assert.equal(cashSummary().expected, 130000, 'el cambio entregado no cuenta: solo el monto cobrado en efectivo');
  registerWithdrawal(1250, 'Bolsas');
  const s = cashSummary();
  assert.equal(s.expected, 128750);
  assert.deepEqual(s.byMethod, { Efectivo: 30000, Transferencia: 0, Tarjeta: 20000 });
  const voided = cashSale([{ itemId: 's1', qty: 1000, price: 50000, discount: 0 }]);
  voidSale(voided, 'Prueba');
  assert.equal(cashSummary().expected, 128750);
});

test('una devolución con descuento al total devuelve lo cobrado, no el precio de lista', () => {
  openCash();
  // 10 jeringas a L 8.00 con 50 % al total: se cobran L 40.00.
  const sale = cashSale([{ itemId: 'p8', unitKey: 'unidad', qty: 10000, price: 800, discount: 0 }], 4000);
  assert.equal(cashSummary().expected, 104000);
  const first = registerReturn(sale, [{ line: sale.lines[0], qty: 3000 }], 'Defectuosas');
  assert.deepEqual([first.amount, first.toCredit, first.cash], [1200, 0, 1200]);
  const rest = registerReturn(sale, [{ line: sale.lines[0], qty: 7000 }], 'Defectuosas');
  assert.equal(rest.amount, 2800);
  assert.equal(cashSummary().returns, 4000);
  assert.equal(cashSummary().expected, 100000, 'devolver todo deja la caja como estaba');
});

test('la devolución de pastillas sueltas redondea al centavo', () => {
  openCash();
  const sale = saleNumber('P-000122'); // 10 pastillas a L 18.00 con L 18.00 de descuento: L 162.00
  const entry = registerReturn(sale, [{ line: sale.lines[0], qty: 3333 }], 'Sobraron');
  assert.equal(entry.amount, 5399); // 162.00 x 3.333 / 10 = 53.9946
  assert.equal(stock('p2'), 47000 + 3333);
});

test('una devolución a crédito rebaja el saldo del cliente y no toca la caja', () => {
  openCash();
  const sale = saleNumber('P-000120'); // 2 sacos a crédito, sin pagar
  assert.equal(customerBalance('c2'), 190000);
  const entry = registerReturn(sale, [{ line: sale.lines[0], qty: 1000 }], 'Saco roto');
  assert.deepEqual([entry.amount, entry.toCredit, entry.cash], [95000, 95000, 0]);
  assert.equal(saleCredit(sale), 95000);
  assert.equal(customerBalance('c2'), 95000);
  assert.equal(cashSummary().returns, 0);
  assert.equal(cashSummary().expected, 100000);
});

test('si el cliente ya abonó, la devolución rebaja hasta el saldo y el resto sale de la caja', () => {
  openCash();
  const sale = registerSale({
    lines: [{ itemId: 'p3', unitKey: 'dosis', qty: 2000, price: 32000, discount: 0 }],
    totalDiscount: 0,
    payments: [{ method: 'Efectivo', amount: 14000 }],
    customerId: 'c3',
    credit: 50000,
  });
  registerCreditPayment('c3', [{ method: 'Efectivo', amount: 45000 }]);
  assert.equal(customerBalance('c3'), 5000);
  const entry = registerReturn(sale, [{ line: sale.lines[0], qty: 2000 }], 'Cambio de opinión');
  assert.deepEqual([entry.amount, entry.toCredit, entry.cash], [64000, 5000, 59000]);
  assert.equal(customerBalance('c3'), 0);
  assert.equal(cashSummary().expected, 100000 + 14000 + 45000 - 59000);
});

test('una venta con devolución no se anula, y con la caja cerrada no se devuelve ni se anula', () => {
  openCash();
  const sale = cashSale([{ itemId: 'p2', unitKey: 'caja', qty: 4000, price: 45000, discount: 0 }]);
  const before = stock('p2');
  registerReturn(sale, [{ line: sale.lines[0], qty: 2000 }], 'Sobraron');
  assert.equal(stock('p2'), before + 60000);
  assert.throws(() => voidSale(sale, 'Prueba'), { message: VOID_WITH_RETURNS });
  assert.equal(stock('p2'), before + 60000, 'el intento de anular no repone nada');
  assert.equal(cashSummary().expected, 100000 + 180000 - 90000);

  const other = cashSale([{ itemId: 'p8', unitKey: 'unidad', qty: 1000, price: 800, discount: 0 }]);
  closeCash(cashSummary().expected, cashSummary().expected);
  assert.throws(() => registerReturn(other, [{ line: other.lines[0], qty: 1000 }], 'x'), { message: CASH_CLOSED });
  assert.throws(() => voidSale(other, 'x'), { message: CASH_CLOSED });
  assert.equal(other.status, 'activa');
});

test('registerReturn rechaza devolver más de lo que queda sin cambiar nada', () => {
  openCash();
  const sale = cashSale([{ itemId: 'p8', unitKey: 'unidad', qty: 2000, price: 800, discount: 0 }]);
  const before = stock('p8');
  assert.throws(() => registerReturn(sale, [{ line: sale.lines[0], qty: 2500 }], 'x'), /pasa lo vendido/);
  assert.equal(stock('p8'), before);
  assert.equal(sale.returns, undefined);
});

test('los reportes restan descuentos y devoluciones, y su total coincide con lo cobrado', () => {
  openCash();
  const sale = cashSale([{ itemId: 'p8', unitKey: 'unidad', qty: 10000, price: 800, discount: 0 }], 4000);
  const ventas = groupByItem(soldLines(today));
  assert.deepEqual(
    ventas.map((r) => [r.item.id, r.qty, r.total, r.cost]),
    [['p8', 10000, 4000, 3500]],
  );
  registerReturn(sale, [{ line: sale.lines[0], qty: 2500 }], 'Defectuosas');
  const after = groupByItem(soldLines(today))[0];
  assert.deepEqual([after.qty, after.total, after.cost], [7500, 3000, 2625]); // 26.25 de costo, 30.00 vendido
  assert.equal(after.total, saleTotal(sale) - cashSummary().returns);

  const rows = REPORTS.find((r) => r.key === 'descuentos').rows(today);
  assert.deepEqual(
    rows.map((r) => [r.what, r.user, r.amount]),
    [
      ['Descuento al total', 'Cajero de ejemplo', 4000],
      ['Devolución: Defectuosas', 'Cajero de ejemplo', 1000],
    ],
  );
});

test('los cierres de ejemplo cuadran con las ventas, abonos y salidas de su día', () => {
  for (const days of [-2, -1]) {
    const day = inDays(days);
    const cash = (list) => list.filter((x) => x.at.startsWith(day)).flatMap((x) => x.payments);
    const sum = (list) => list.filter((p) => p.method === 'Efectivo').reduce((s, p) => s + p.amount, 0);
    const salesCash = sum(cash(sales.filter((s) => s.status === 'activa')));
    const paymentsCash = sum(cash(creditPayments));
    const withdrawals = cashWithdrawals.filter((w) => w.at.startsWith(day)).reduce((s, w) => s + w.amount, 0);
    const closing = closings.find((c) => c.date === day);
    assert.equal(closing.expected, settings.cashFund + salesCash + paymentsCash - withdrawals, `cierre del ${day}`);
  }
});

test('cerrar de nuevo un día reabierto reemplaza su cierre en vez de sumar otro', () => {
  openCash();
  closeCash(100000, 100000);
  const row = closings.find((c) => c.date === TODAY);
  row.reopened = true;
  Object.assign(store.cash, { open: true, closed: false });
  closeCash(100000, 99050);
  const todays = closings.filter((c) => c.date === TODAY);
  assert.equal(todays.length, 1);
  assert.deepEqual([todays[0].counted, todays[0].reopened], [99050, false]);
});

test('baseCost pasa el costo de la unidad recibida a la unidad base y redondea', () => {
  assert.equal(baseCost(95000, 100000), 950); // saco de 100 lb a L 950.00: L 9.50 la libra
  assert.equal(baseCost(33000, 30000), 1100); // caja de 30 a L 330.00: L 11.00 la pastilla
  assert.equal(baseCost(1000, 3000), 333); // L 10.00 por 3: 3.333 baja a 3.33
  assert.equal(baseCost(1000, 1500), 667); // 6.6667 sube a 6.67
});

test('alertCounts no cuenta un producto desactivado', () => {
  const before = alertCounts().low;
  item('p7').active = false; // collar sin existencia
  assert.equal(alertCounts().low, before - 1);
});

test('daySummary suma lo vendido hoy menos descuentos y devoluciones, sin anuladas, y lo que deben los clientes', () => {
  const start = daySummary();
  openCash();
  // 3 jeringas de L 8.00 con L 0.50 de descuento al total: L 23.50.
  const sale = cashSale([{ itemId: 'p8', unitKey: 'unidad', qty: 3000, price: 800, discount: 0 }], 50);
  const voided = cashSale([{ itemId: 's1', qty: 1000, price: 50000, discount: 0 }]);
  voidSale(voided, 'Prueba');
  assert.equal(daySummary().count, start.count + 1);
  assert.equal(daySummary().sold, start.sold + 2350);
  registerReturn(sale, [{ line: sale.lines[0], qty: 1000 }], 'Prueba');
  // Una de tres unidades devuelve un tercio de lo cobrado: 2350 / 3 = 783.33, redondeado a 783.
  assert.equal(daySummary().sold, start.sold + 2350 - sale.returns[0].amount);
  assert.equal(sale.returns[0].amount, 783);
});

test('daySummary suma los saldos a crédito y cuenta cada cliente una vez; un saldo 0 o negativo no cuenta', () => {
  openCash();
  assert.equal(customerBalance('c3'), 0);
  const start = daySummary();
  const creditSale = (credit) =>
    registerSale({
      lines: [{ itemId: 'p8', unitKey: 'unidad', qty: 1000, price: 800, discount: 0 }],
      totalDiscount: 0,
      payments: [],
      customerId: 'c3',
      credit,
    });
  creditSale(50000);
  assert.deepEqual([daySummary().receivable, daySummary().debtors], [start.receivable + 50000, start.debtors + 1]);
  creditSale(10050);
  assert.deepEqual([daySummary().receivable, daySummary().debtors], [start.receivable + 60050, start.debtors + 1]);
  registerCreditPayment('c3', [{ method: 'Efectivo', amount: 60050 }]);
  assert.deepEqual([daySummary().receivable, daySummary().debtors], [start.receivable, start.debtors]);
  // Un abono de más deja el saldo en L -1.00: no resta de lo que deben los demás.
  registerCreditPayment('c3', [{ method: 'Efectivo', amount: 100 }]);
  assert.equal(customerBalance('c3'), -100);
  assert.deepEqual([daySummary().receivable, daySummary().debtors], [start.receivable, start.debtors]);
});

test('initialTheme usa el tema elegido si es válido y, si no, el del sistema', () => {
  assert.equal(initialTheme('dark', false), 'dark');
  assert.equal(initialTheme('light', true), 'light');
  assert.equal(initialTheme(null, true), 'dark');
  assert.equal(initialTheme(null, false), 'light');
  assert.equal(initialTheme('azul', true), 'dark');
  assert.equal(initialTheme('', false), 'light');
});
