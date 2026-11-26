import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clockBehindMessage,
  differenceText,
  expectedCash,
  incomeByMethod,
  noteProblem,
  staleCashMessage,
} from '../../src/renderer/js/shared/cash.js';

const methods = (cash, transfer = 0, card = 0) => ({ cash, transfer, card });

test('la diferencia del cuadre dice si sobra, falta o cuadra, al centavo', () => {
  assert.equal(differenceText(0), 'Cuadra');
  assert.equal(differenceText(1), 'Sobran L 0.01');
  assert.equal(differenceText(-125050), 'Faltan L 1,250.50');
});

test('el efectivo esperado suma fondo, ventas y abonos en efectivo, y resta devoluciones, salidas y anulaciones de otros días', () => {
  const summary = {
    openingFundCents: 100000,
    sales: { byMethod: methods(40050, 20000, 4950) },
    creditPayments: { byMethod: methods(7025, 4975) },
    returns: { cashCents: 10000 },
    withdrawals: { totalCents: 2575 },
    earlierVoids: { byMethod: methods(1, 500) },
  };
  assert.equal(expectedCash(summary), 134499);
  // Sin efectivo y con más salidas que entradas, puede quedar por debajo de 0: la pantalla lo muestra igual.
  assert.equal(
    expectedCash({ ...summary, openingFundCents: 0, sales: { byMethod: methods(0) }, creditPayments: { byMethod: methods(0) } }),
    -12576,
  );
});

test('la nota del cierre es opcional y admite hasta 300 caracteres', () => {
  assert.equal(noteProblem(''), '');
  assert.equal(noteProblem('  '), '');
  assert.equal(noteProblem('x'.repeat(300)), '');
  assert.equal(noteProblem('x'.repeat(301)), 'La nota admite hasta 300 caracteres.');
  assert.equal(noteProblem('🙂'.repeat(300)), '');
});

test('el aviso de la caja de otro día dice la fecha y qué hacer', () => {
  assert.equal(staleCashMessage('2026-11-15'), 'La caja del 2026-11-15 sigue abierta. Cerrarla en Caja y después abrir la de hoy.');
});

test('el aviso del reloj atrasado dice las dos fechas y qué revisar', () => {
  assert.equal(
    clockBehindMessage('2026-11-15', '2026-11-16'),
    'La fecha de la computadora (2026-11-15) es anterior a la de la última caja (2026-11-16). Revisar la fecha y la hora de la computadora.',
  );
});

test('lo que entró por método suma ventas y abonos y resta lo anulado hoy de otros días', () => {
  const byMethod = (cash, transfer, card) => ({ cash, transfer, card });
  const summary = {
    sales: { byMethod: byMethod(10050, 2000, 0) },
    creditPayments: { byMethod: byMethod(1, 0, 3000) },
    earlierVoids: { byMethod: byMethod(51, 2000, 0) },
  };
  assert.deepEqual(incomeByMethod(summary), byMethod(10000, 0, 3000));
});
