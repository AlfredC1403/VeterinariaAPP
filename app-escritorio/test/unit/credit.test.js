import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  balanceText,
  customerKey,
  customerNameProblem,
  identityKey,
  identityProblem,
  inactiveCustomerMessage,
  overLimitMessage,
  owesText,
  paymentCode,
  phoneProblem,
} from '../../src/renderer/js/shared/credit.js';

test('la identidad se compara sin espacios, guiones ni mayúsculas', () => {
  assert.equal(identityKey(' 0801-1990-12345 '), '0801199012345');
  assert.equal(identityKey('ab 12-c'), 'AB12C');
  assert.equal(customerKey('  María   NÚÑEZ '), 'maria nunez');
});

test('avisos de nombre, identidad y teléfono', () => {
  assert.equal(customerNameProblem(''), 'Ingresar el nombre del cliente.');
  assert.equal(customerNameProblem('a'.repeat(80)), '');
  assert.equal(customerNameProblem('a'.repeat(81)), 'El nombre admite hasta 80 caracteres.');
  assert.equal(identityProblem(''), '');
  assert.equal(identityProblem('0801-1990-12345'), '');
  assert.equal(identityProblem('A1234567'), '');
  assert.equal(identityProblem('1'.repeat(21)), 'La identidad admite hasta 20 caracteres.');
  assert.match(identityProblem('0801.1990'), /solo números, letras y guiones/);
  assert.match(identityProblem('---'), /solo números, letras y guiones/);
  assert.equal(phoneProblem(''), '');
  assert.equal(phoneProblem('+504 9876-5432'), '');
  assert.match(phoneProblem('9876 x'), /solo números/);
  assert.match(phoneProblem('- -'), /solo números/);
  assert.equal(phoneProblem('1'.repeat(21)), 'El teléfono admite hasta 20 caracteres.');
});

test('saldo, código del abono y aviso del límite', () => {
  assert.equal(balanceText(70000), 'L 700.00');
  assert.equal(balanceText(0), 'L 0.00');
  assert.equal(balanceText(-1), 'L 0.01 a favor');
  // Con saldo a favor no dice "Debe": la línea se contradiría.
  assert.equal(owesText(70050), 'Debe L 700.50');
  assert.equal(owesText(0), 'Debe L 0.00');
  assert.equal(owesText(-5000), 'L 50.00 a favor');
  assert.equal(
    inactiveCustomerMessage('Juan'),
    'El cliente Juan está desactivado y ya no compra a crédito. Activarlo en Clientes con crédito o elegir otro cliente.',
  );
  assert.equal(paymentCode('P', 12), 'P-A-000012');
  assert.equal(
    overLimitMessage({ name: 'Juan', balanceCents: 70001, creditCents: 40000, limitCents: 100000 }),
    'Con esta venta, Juan quedaría debiendo L 1,100.01 y su límite es L 1,000.00.',
  );
});
