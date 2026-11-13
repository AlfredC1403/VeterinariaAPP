// Reglas de la venta en los bocetos: dinero en centavos y cantidades en milésimas (RD-26).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { items, sales, settings } from '../src/data.js';
import { cashSummary, lineTotal, saleTotal, store } from '../src/store.js';
import { consume, openCash, registerSale, registerWithdrawal, voidSale } from '../src/actions.js';

const item = (id) => items.find((i) => i.id === id);
const lotQty = (id) => item(id).lots.map((l) => l.qty);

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

test('consume rebaja primero el lote que vence antes y cuenta lo que falta', () => {
  const p1 = item('p1');
  const before = lotQty('p1');
  const total = before.reduce((a, b) => a + b, 0);
  assert.deepEqual(consume(p1, 2500), { withoutStock: 0 });
  assert.deepEqual(lotQty('p1'), [before[0] - 2000, before[1] - 500, before[2]]);
  assert.deepEqual(consume(p1, total), { withoutStock: 2500 });
  assert.ok(lotQty('p1').every((q) => q === 0));
});

test('registerSale numera la venta y rebaja la existencia; voidSale la devuelve y la marca anulada', () => {
  const stock = () => item('p3').lots.reduce((s, l) => s + l.qty, 0);
  const before = stock();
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
  assert.equal(stock(), before - 2000);
  assert.ok(sales.includes(sale));
  voidSale(sale, 'Prueba');
  assert.equal(stock(), before);
  assert.equal(sale.status, 'anulada');
  assert.equal(sale.voidReason, 'Prueba');
  assert.ok(sales.includes(sale), 'la venta anulada no se borra');
});

test('cashSummary suma fondo y efectivo del día, y resta salidas; una venta anulada no cuenta', () => {
  openCash();
  assert.equal(store.cash.fund, settings.cashFund);
  const start = cashSummary().expected;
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
  assert.equal(cashSummary().expected, start + 30000, 'el cambio entregado no cuenta: solo el monto cobrado en efectivo');
  registerWithdrawal(1250, 'Bolsas');
  const s = cashSummary();
  assert.equal(s.expected, start + 30000 - 1250);
  assert.equal(s.byMethod.Tarjeta >= 20000, true);
  const voided = registerSale({
    lines: [{ itemId: 's1', qty: 1000, price: 50000, discount: 0 }],
    totalDiscount: 0,
    payments: [{ method: 'Efectivo', amount: 50000 }],
    customerId: null,
    credit: 0,
  });
  voidSale(voided, 'Prueba');
  assert.equal(cashSummary().expected, start + 30000 - 1250);
});
