import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanText,
  codeProblem,
  itemKey,
  moneyTextProblem,
  nameProblem,
  saleUnitNameProblem,
  singleUnitProblem,
  unitLockedProblem,
  ZERO_PRICE,
} from '../../src/renderer/js/shared/items.js';
import { parseMoney } from '../../src/renderer/js/shared/money.js';

test('cleanText quita los espacios de más y devuelve vacío si no es texto', () => {
  assert.equal(cleanText('  Saco   de  100 libras '), 'Saco de 100 libras');
  assert.equal(cleanText(null), '');
  assert.equal(cleanText(12), '');
});

test('itemKey no distingue mayúsculas ni tildes, para buscar y comparar códigos', () => {
  assert.equal(itemKey(' MED-001 '), itemKey('med-001'));
  assert.equal(itemKey('Vacúna'), itemKey('vacuna'));
  // Distinto de las categorías y unidades: al buscar, "pina" encuentra "Piña".
  assert.equal(itemKey('Piña'), itemKey('pina'));
});

test('los avisos de la unidad del producto usan su nombre y su plural', () => {
  assert.equal(
    unitLockedProblem('frasco de 100 ml'),
    'Este producto ya tiene unidades de venta, que equivalen a frascos de 100 ml. La unidad no se puede cambiar: dejar frasco de 100 ml o crear otro producto con la unidad nueva.',
  );
  assert.equal(
    singleUnitProblem('libra'),
    'Para vender 1 libra se usa el precio del producto, que se cambia en Cambiar datos. Escribir otra cantidad.',
  );
});

test('codeProblem, nameProblem y saleUnitNameProblem piden el texto y avisan del largo máximo', () => {
  assert.equal(codeProblem('   '), 'Ingresar el código.');
  assert.equal(codeProblem('A'.repeat(20)), '');
  assert.equal(codeProblem('A'.repeat(21)), 'El código admite hasta 20 caracteres.');
  assert.equal(nameProblem(''), 'Ingresar el nombre.');
  assert.equal(nameProblem(`${'n'.repeat(80)}   `), '');
  assert.equal(nameProblem('n'.repeat(81)), 'El nombre admite hasta 80 caracteres.');
  assert.match(saleUnitNameProblem(' '), /^Ingresar el nombre de la unidad de venta/);
  assert.equal(saleUnitNameProblem('s'.repeat(40)), '');
  assert.equal(saleUnitNameProblem('s'.repeat(41)), 'El nombre admite hasta 40 caracteres.');
});

test('moneyTextProblem: vacío, mal escrito, cero cuando no vale, y montos con decimales', () => {
  const opts = { empty: 'Ingresar el precio.', zero: ZERO_PRICE };
  assert.equal(moneyTextProblem('  ', opts), 'Ingresar el precio.');
  assert.equal(moneyTextProblem(undefined, opts), 'Ingresar el precio.');
  assert.equal(moneyTextProblem('abc', opts), parseMoney('abc').error);
  assert.equal(moneyTextProblem('0', opts), ZERO_PRICE);
  assert.equal(moneyTextProblem('0.00', { empty: 'Ingresar el costo. Puede ser 0.' }), '');
  assert.equal(moneyTextProblem('1,250.50', opts), '');
  assert.equal(moneyTextProblem('0.01', opts), '');
});
