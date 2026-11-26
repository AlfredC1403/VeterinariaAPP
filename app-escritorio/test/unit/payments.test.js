import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPayments } from '../../src/main/payments.js';
import { UserError } from '../../src/main/errors.js';

const fails = (fn, field, message) =>
  assert.throws(fn, (error) => error instanceof UserError && error.field === field && error.message === message);

test('pago mixto: ordena los métodos, suma lo pagado y calcula el cambio con centavos', () => {
  const result = checkPayments(
    [
      { method: 'card', amountCents: 10001 },
      { method: 'cash', amountCents: 4999 },
    ],
    5000,
    15000,
  );
  assert.deepEqual(result, {
    list: [
      { method: 'cash', amountCents: 4999 },
      { method: 'card', amountCents: 10001 },
    ],
    paid: 15000,
    received: 5000,
    change: 1,
  });
  assert.equal(checkPayments([{ method: 'cash', amountCents: 100 }], undefined, 100).received, null);
});

test('la suma tiene que dar el total, salvo en un abono (total null) o en una venta a crédito (partial)', () => {
  const one = [{ method: 'transfer', amountCents: 9999 }];
  fails(() => checkPayments(one, null, 10000), 'payments', 'Faltan L 0.01 para completar el total.');
  fails(() => checkPayments(one, null, 9998), 'payments', 'Los pagos pasan el total por L 0.01. Revisar los montos.');
  fails(() => checkPayments(one, null, 9998, { partial: true }), 'payments', 'Los pagos pasan el total por L 0.01. Revisar los montos.');
  assert.equal(checkPayments(one, null, 10000, { partial: true }).paid, 9999);
  assert.equal(checkPayments([], null, 10000, { partial: true }).paid, 0);
  assert.equal(checkPayments(one, null, null).paid, 9999);
});

test('avisos de cada fila y del efectivo recibido', () => {
  fails(
    () =>
      checkPayments(
        [
          { method: 'cash', amountCents: 1 },
          { method: 'cash', amountCents: 2 },
        ],
        null,
        3,
      ),
    'payments.1.amountCents',
    'Efectivo está dos veces. Juntar los montos en una sola fila.',
  );
  fails(
    () => checkPayments([{ method: 'card', amountCents: 0 }], null, 0),
    'payments.0.amountCents',
    'Ingresar el monto o quitar este método.',
  );
  fails(
    () => checkPayments([{ method: 'card', amountCents: 100 }], 100, 100),
    'cashReceivedCents',
    'El efectivo recibido solo va con un pago en efectivo.',
  );
  fails(
    () => checkPayments([{ method: 'cash', amountCents: 100 }], 99, 100),
    'cashReceivedCents',
    'El efectivo recibido no alcanza para el monto en efectivo. Revisar lo recibido.',
  );
  assert.throws(() => checkPayments(null, null, 0), TypeError);
  assert.throws(() => checkPayments([{ method: 'cheque', amountCents: 1 }], null, 1), TypeError);
});
