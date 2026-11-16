import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDayEnd, localDayStart, parseLocalDate } from '../../src/renderer/js/shared/dates.js';

test('el día local de Honduras empieza a las 06:00 UTC y termina al empezar el siguiente', () => {
  assert.equal(localDayStart('2026-11-15').toISOString(), '2026-11-15T06:00:00.000Z');
  assert.equal(localDayEnd('2026-11-15').toISOString(), '2026-11-16T06:00:00.000Z');
  assert.equal(localDayEnd('2026-12-31').toISOString(), '2027-01-01T06:00:00.000Z');
  assert.equal(localDayEnd('2028-02-28').toISOString(), '2028-02-29T06:00:00.000Z');
});

test('con horario de verano el inicio del día sigue la hora local', () => {
  assert.equal(localDayStart('2026-07-01', 'America/New_York').toISOString(), '2026-07-01T04:00:00.000Z');
  assert.equal(localDayStart('2026-01-15', 'America/New_York').toISOString(), '2026-01-15T05:00:00.000Z');
  assert.equal(localDayStart('2026-11-15', 'UTC').toISOString(), '2026-11-15T00:00:00.000Z');
});

test('una fecha que no existe o mal escrita no da rango', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '15-11-2026', '2026-1-5', '', null, 20261115]) {
    assert.equal(parseLocalDate(bad), null, String(bad));
    assert.equal(localDayStart(bad), null, String(bad));
    assert.equal(localDayEnd(bad), null, String(bad));
  }
  assert.deepEqual(parseLocalDate('2028-02-29'), { year: 2028, month: 2, day: 29 });
});
