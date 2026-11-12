import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldTail, labelStep, niceTicks } from '../../public/js/shared/chart-scale.js';

test('niceTicks da marcas redondas desde 0 que cubren el máximo', () => {
  assert.deepEqual(niceTicks(475000), [0, 200000, 400000, 600000]);
  assert.deepEqual(niceTicks(400000), [0, 100000, 200000, 300000, 400000]);
  assert.deepEqual(niceTicks(42), [0, 20, 40, 60]);
  assert.deepEqual(niceTicks(7), [0, 2, 4, 6, 8]);
  // Con centavos o conteos el paso nunca baja de 1.
  assert.deepEqual(niceTicks(1), [0, 1]);
  assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(0), [0]);
  assert.deepEqual(niceTicks(-5), [0]);
});

test('labelStep muestra una fecha de cada tantas según las que caben', () => {
  assert.equal(labelStep(11, 7), 2);
  assert.equal(labelStep(31, 4), 8);
  assert.equal(labelStep(5, 10), 1);
  // Si no cabe ninguna, se deja al menos una.
  assert.equal(labelStep(31, 0), 31);
});

test('foldTail junta las filas que pasan del máximo en una sola', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ label: `C${i}`, value: 100 - i }));
  const folded = foldTail(rows, (n) => `Otras ${n}`);
  assert.equal(folded.length, 8);
  assert.deepEqual(folded.at(-1), { label: 'Otras 3', value: 93 + 92 + 91 });
  assert.equal(folded[6].label, 'C6');
  const eight = rows.slice(0, 8);
  assert.equal(
    foldTail(eight, () => 'x'),
    eight,
  );
});
