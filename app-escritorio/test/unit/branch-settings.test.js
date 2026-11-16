import { test } from 'node:test';
import assert from 'node:assert/strict';
import { URGENT_NOT_BEFORE_WARNING, wholeFieldProblem, wholeNumber } from '../../src/renderer/js/shared/branch-settings.js';

test('un campo entero acepta solo cifras', () => {
  assert.equal(wholeNumber(' 90 '), 90);
  assert.equal(wholeNumber('007'), 7);
  for (const text of ['', '9.5', '-1', '1,000', 'abc', '1e3', '1234567', null]) assert.ok(Number.isNaN(wholeNumber(text)), String(text));
});

test('los días y el ancho del ticket se revisan en sus bordes', () => {
  assert.equal(wholeFieldProblem('expiryWarningDays', 1), '');
  assert.equal(wholeFieldProblem('expiryWarningDays', 365), '');
  assert.match(wholeFieldProblem('expiryWarningDays', 0), /alerta amarilla/);
  assert.match(wholeFieldProblem('expiryWarningDays', 366), /alerta amarilla/);
  assert.match(wholeFieldProblem('expiryWarningDays', Number.NaN), /número entero/);
  assert.equal(wholeFieldProblem('ticketWidthMm', 58), '');
  assert.equal(wholeFieldProblem('ticketWidthMm', 80), '');
  assert.match(wholeFieldProblem('ticketWidthMm', 57), /58 a 80/);
  assert.match(wholeFieldProblem('ticketWidthMm', 70.5), /58 a 80/);
});

test('la alerta roja tiene menos días que la amarilla', () => {
  assert.equal(wholeFieldProblem('expiryUrgentDays', 29, { expiryWarningDays: 30 }), '');
  assert.equal(wholeFieldProblem('expiryUrgentDays', 30, { expiryWarningDays: 30 }), URGENT_NOT_BEFORE_WARNING);
  // Si la amarilla está mal escrita, su propio campo muestra el aviso y la roja no se compara.
  assert.equal(wholeFieldProblem('expiryUrgentDays', 30, { expiryWarningDays: Number.NaN }), '');
});

test('con la amarilla fuera de rango solo avisa la amarilla, no la comparación', () => {
  for (const warning of [0, 366, 1000]) {
    assert.match(wholeFieldProblem('expiryWarningDays', warning), /alerta amarilla/);
    assert.equal(wholeFieldProblem('expiryUrgentDays', 30, { expiryWarningDays: warning }), '', String(warning));
  }
  assert.equal(wholeFieldProblem('expiryUrgentDays', 365, { expiryWarningDays: 365 }), URGENT_NOT_BEFORE_WARNING);
});
