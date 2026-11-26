import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  baseQuantity,
  branchPrefix,
  computeSale,
  discountAmount,
  discountShares,
  formatRate,
  lineGross,
  lineRefund,
  parseRate,
  parseReturnQuantity,
  reasonProblem,
  refundFor,
  LINE_ROUNDS_TO_ZERO,
  RETURN_TOO_PRECISE,
  SALE_TOO_LARGE,
  saleCode,
  SALE_STATUS_LABELS,
  shownSaleStatus,
} from '../../src/renderer/js/shared/sales.js';
import { MAX_MONEY_CENTS } from '../../src/renderer/js/shared/money.js';

test('el porcentaje se muestra sin ceros de más', () => {
  assert.equal(formatRate(1250), '12.5 %');
  assert.equal(formatRate(1000), '10 %');
  assert.equal(formatRate(75), '0.75 %');
});

test('el importe de una línea se redondea al centavo, la mitad hacia arriba', () => {
  assert.equal(lineGross(1050, 2500), 2625);
  // 3.33 × 0.5 = 1.665: sube a 1.67.
  assert.equal(lineGross(333, 500), 167);
  assert.equal(lineGross(333, 1), 0);
  assert.equal(lineGross(1, 500), 1);
  assert.equal(lineGross(MAX_MONEY_CENTS, 2000), null);
  assert.equal(discountAmount(333, { kind: 'percent', value: 1500 }), 50);
  assert.equal(discountAmount(333, { kind: 'amount', value: 33 }), 33);
  assert.equal(discountAmount(333, null), 0);
});

test('las partes del descuento al total suman exacto y el residuo va a la mayor fracción', () => {
  assert.deepEqual(discountShares([100, 100, 100], 100), [34, 33, 33]);
  assert.deepEqual(discountShares([250, 300, 323], 61), [17, 21, 23]);
  assert.deepEqual(discountShares([0, 500], 100), [0, 100]);
  assert.deepEqual(discountShares([0, 0], 0), [0, 0]);
  for (const [amounts, discount] of [
    [[1, 1, 1, 1, 1, 1, 1], 5],
    [[999, 1, 1], 7],
    [[123457, 98765, 1], 99999],
  ]) {
    assert.equal(
      discountShares(amounts, discount).reduce((a, b) => a + b, 0),
      discount,
    );
  }
});

test('computeSale junta líneas, descuentos y total, y dice qué línea no cuadra', () => {
  const sale = computeSale(
    [
      { priceCents: 250, qtyMilli: 3000, discount: { kind: 'amount', value: 50 } },
      { priceCents: 30000, qtyMilli: 1000, discount: null },
    ],
    { kind: 'percent', value: 1000 },
  );
  assert.deepEqual(sale, {
    lines: [
      { gross: 750, discount: 50, share: 70, net: 630 },
      { gross: 30000, discount: 0, share: 3000, net: 27000 },
    ],
    subtotal: 30750,
    linesDiscount: 50,
    totalDiscount: 3070,
    total: 27630,
  });
  assert.equal(
    sale.lines.reduce((s, l) => s + l.net, 0),
    sale.total,
  );
  assert.deepEqual(computeSale([{ priceCents: 100, qtyMilli: 1000, discount: { kind: 'amount', value: 101 } }], null), {
    problem: 'El descuento no puede pasar del importe. Escribir un monto menor.',
    index: 0,
    field: 'discount',
  });
  assert.deepEqual(computeSale([{ priceCents: 100, qtyMilli: 1000, discount: null }], { kind: 'amount', value: 101 }), {
    problem: 'El descuento no puede pasar del total. Escribir un monto menor.',
    index: null,
    field: null,
  });
  assert.deepEqual(computeSale([{ priceCents: MAX_MONEY_CENTS, qtyMilli: 2000, discount: null }], null), {
    problem: SALE_TOO_LARGE,
    index: 0,
    field: 'quantityMilli',
  });
  // Una milésima a L 2.50 da 0.25 centavos: redondea a L 0.00.
  assert.deepEqual(computeSale([{ priceCents: 250, qtyMilli: 1, discount: null }], null), {
    problem: LINE_ROUNDS_TO_ZERO,
    index: 0,
    field: 'quantityMilli',
  });
  assert.equal(computeSale([{ priceCents: 250, qtyMilli: 2, discount: null }], null).total, 1);
  assert.deepEqual(
    computeSale(
      [
        { priceCents: MAX_MONEY_CENTS, qtyMilli: 1000, discount: null },
        { priceCents: 1, qtyMilli: 1000, discount: null },
      ],
      null,
    ),
    { problem: SALE_TOO_LARGE, index: null, field: null },
  );
});

test('varias devoluciones parciales devuelven lo mismo que una sola', () => {
  const net = 1000;
  const parts = [1000, 1000, 1000].map((qty, i) => refundFor({ net, qtySold: 3000, done: i * 1000, qty }));
  assert.deepEqual(parts, [333, 334, 333]);
  assert.equal(refundFor({ net, qtySold: 3000, done: 0, qty: 3000 }), 1000);
  assert.equal(refundFor({ net: 0, qtySold: 1000, done: 0, qty: 1000 }), 0);
});

test('cantidad en la unidad del producto, letra de la sucursal y motivo', () => {
  assert.equal(baseQuantity(1500, 100000), 150000n);
  assert.equal(baseQuantity(1, 1500), null);
  assert.equal(branchPrefix('Principal'), 'P');
  assert.equal(branchPrefix('El Carbón'), 'E');
  assert.equal(branchPrefix('  Úrsula'), 'U');
  assert.equal(branchPrefix('123'), 'V');
  assert.equal(branchPrefix(null), 'V');
  assert.equal(saleCode('C', 42), 'C-000042');
  assert.equal(saleCode('P', 1234567), 'P-1234567');
  assert.equal(reasonProblem('  ', 'anulación'), 'Escribir el motivo de la anulación.');
  assert.equal(reasonProblem('x'.repeat(301), 'anulación'), 'El motivo admite hasta 300 caracteres.');
  assert.equal(reasonProblem('Error de cobro', 'devolución'), '');
  // Un emoji ocupa dos unidades de UTF-16 pero cuenta como un carácter.
  assert.equal(reasonProblem('🐶'.repeat(300), 'devolución'), '');
  assert.equal(reasonProblem('🐶'.repeat(301), 'devolución'), 'El motivo admite hasta 300 caracteres.');
});

test('el porcentaje se escribe con hasta 2 decimales, de más de 0 a 100', () => {
  assert.deepEqual(parseRate('10'), { ok: true, value: 1000 });
  assert.deepEqual(parseRate(' 12.5 % '), { ok: true, value: 1250 });
  assert.deepEqual(parseRate('.75'), { ok: true, value: 75 });
  assert.deepEqual(parseRate('100'), { ok: true, value: 10000 });
  assert.equal(parseRate('').error, 'Ingresar el porcentaje del descuento.');
  assert.equal(parseRate('0').error, 'El descuento tiene que ser mayor que 0.');
  assert.equal(parseRate('100.01').error, 'El porcentaje tiene que ser 100 o menos.');
  assert.equal(parseRate('1000').error, 'El porcentaje tiene que ser 100 o menos.');
  assert.equal(parseRate('12.345').error, 'El porcentaje lleva como máximo 2 decimales, por ejemplo 12.75.');
  assert.equal(parseRate('-5').error, 'El porcentaje no puede ser negativo. Escribir un número mayor que 0 y hasta 100.');
  assert.equal(parseRate('abc').error, 'El porcentaje tiene que ser un número, por ejemplo 10 o 12.5.');
  assert.equal(parseRate('1,5').error, 'El porcentaje tiene que ser un número, por ejemplo 10 o 12.5.');
  assert.equal(formatRate(1250), '12.5 %');
  assert.equal(formatRate(1000), '10 %');
  assert.equal(formatRate(75), '0.75 %');
});

// Una línea como la devuelve getSale: 3 pastillas por L 8.90 netos, ya devuelta 1.
const pills = {
  allowsFraction: false,
  factorMilli: 1000,
  unitName: 'pastilla',
  netCents: 890,
  qtyMilli: 3000,
  returnedQtyMilli: 1000,
  returnableQtyMilli: 2000,
};
// 2.5 libras por L 26.25, nada devuelto.
const pounds = {
  allowsFraction: true,
  factorMilli: 1000,
  unitName: 'libra',
  netCents: 2625,
  qtyMilli: 2500,
  returnedQtyMilli: 0,
  returnableQtyMilli: 2500,
};

test('la cantidad a devolver se revisa al escribir, con los mismos avisos que la capa de datos', () => {
  assert.deepEqual(parseReturnQuantity('', pills), { qty: 0 });
  assert.deepEqual(parseReturnQuantity('  ', pills), { qty: 0 });
  assert.deepEqual(parseReturnQuantity('2', pills), { qty: 2000 });
  assert.deepEqual(parseReturnQuantity('3', pills), { error: 'Se pueden devolver hasta 2 pastillas.' });
  assert.deepEqual(parseReturnQuantity('0', pills), { error: 'La cantidad tiene que ser mayor que 0.' });
  assert.deepEqual(parseReturnQuantity('-1', pills), { error: 'La cantidad tiene que ser mayor que 0.' });
  assert.deepEqual(parseReturnQuantity('abc', pills), { error: 'La cantidad tiene que ser un número entero.' });
  assert.deepEqual(parseReturnQuantity('0.5', pills), { error: 'Este producto se maneja por unidad: la cantidad tiene que ser entera.' });
  assert.deepEqual(parseReturnQuantity('1.0', pills), { qty: 1000 });
  assert.deepEqual(parseReturnQuantity('1.25', pounds), { qty: 1250 });
  assert.deepEqual(parseReturnQuantity('2.501', pounds), { error: 'Se pueden devolver hasta 2.5 libras.' });
  assert.deepEqual(parseReturnQuantity('0.0001', pounds), {
    error: 'La cantidad lleva como máximo 3 decimales, por ejemplo 2.125.',
  });
  // Una unidad de venta de 1.5 libras: 0.001 de ella serían 1.5 milésimas de libra.
  const bag = { ...pounds, factorMilli: 1500, returnableQtyMilli: 2000 };
  assert.deepEqual(parseReturnQuantity('0.001', bag), { error: RETURN_TOO_PRECISE });
  assert.deepEqual(parseReturnQuantity('0.002', bag), { qty: 2 });
});

test('el monto de una devolución sale de lo cobrado, con decimales y redondeo', () => {
  // 1 de las 2 pastillas que quedan: 8.90 * 2/3 - 8.90 * 1/3, redondeados al centavo, son 5.93 - 2.97.
  assert.equal(lineRefund(pills, 1000), 296);
  assert.equal(lineRefund(pills, 2000), 593);
  // Las dos devoluciones de la misma línea suman lo cobrado: 2.97 + 2.96 + 2.97.
  assert.equal(
    lineRefund({ ...pills, returnedQtyMilli: 0 }, 1000) + lineRefund(pills, 1000) + lineRefund({ ...pills, returnedQtyMilli: 2000 }, 1000),
    890,
  );
  // 1.25 de 2.5 libras: la mitad de 26.25 es 13.125, que sube a 13.13; la otra mitad devuelve 13.12.
  assert.equal(lineRefund(pounds, 1250), 1313);
  assert.equal(lineRefund({ ...pounds, returnedQtyMilli: 1250 }, 1250), 1312);
});

test('una venta activa con una parte a crédito se muestra A crédito; devuelta o anulada sigue con su estado', () => {
  assert.equal(SALE_STATUS_LABELS[shownSaleStatus('active', 1)], 'A crédito');
  assert.equal(SALE_STATUS_LABELS[shownSaleStatus('active', 0)], 'Pagada');
  assert.equal(SALE_STATUS_LABELS[shownSaleStatus('active', null)], 'Pagada');
  assert.equal(SALE_STATUS_LABELS[shownSaleStatus('returned', 40000)], 'Con devolución');
  assert.equal(SALE_STATUS_LABELS[shownSaleStatus('voided', 40000)], 'Anulada');
});
