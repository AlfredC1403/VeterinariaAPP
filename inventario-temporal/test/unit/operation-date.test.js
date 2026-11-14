import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { OPERATION_DATE_MAX_DAYS, earliestOperationDate, operationDateError } from '../../public/js/shared/operation-date.js';

describe('fecha de la operación', () => {
  test('vacía, hoy o dentro del límite es válida', () => {
    assert.equal(operationDateError('', '2026-11-14'), '');
    assert.equal(operationDateError(null, '2026-11-14'), '');
    assert.equal(operationDateError('2026-11-14', '2026-11-14'), '');
    assert.equal(operationDateError('2026-11-13', '2026-11-14'), '');
    assert.equal(operationDateError('2026-10-14', '2026-11-14'), '');
  });

  test('el límite cuenta 31 días, también al cruzar meses y años', () => {
    assert.equal(OPERATION_DATE_MAX_DAYS, 31);
    assert.equal(earliestOperationDate('2026-11-14'), '2026-10-14');
    assert.equal(earliestOperationDate('2026-03-01'), '2026-01-29');
    assert.equal(earliestOperationDate('2027-01-15'), '2026-12-15');
    assert.equal(earliestOperationDate('2028-03-01'), '2028-01-30');
  });

  test('un día antes del límite dice desde qué fecha se puede', () => {
    assert.equal(
      operationDateError('2026-10-13', '2026-11-14'),
      'Solo se pueden registrar operaciones de los últimos 31 días. Elegir una fecha desde 2026-10-14.',
    );
  });

  test('una fecha posterior a hoy no se acepta', () => {
    assert.match(operationDateError('2026-11-15', '2026-11-14'), /no puede ser posterior a hoy/);
  });

  test('una fecha mal escrita pide escribirla bien', () => {
    for (const value of ['14/11/2026', '2026-1-5', 20261114, {}]) {
      assert.match(operationDateError(value, '2026-11-14'), /aaaa-mm-dd/, String(value));
    }
  });

  test('una fecha que no existe da el mismo mensaje que el calendario', () => {
    assert.equal(operationDateError('2026-02-29', '2026-03-01'), 'La fecha 2026-02-29 no existe. Revisar el día y el mes.');
  });
});
