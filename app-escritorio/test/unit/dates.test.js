import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDayEnd, localDayStart } from '../../src/renderer/js/shared/dates.js';

test('el día local de Honduras empieza a las 06:00 UTC y termina al empezar el siguiente', () => {
  assert.equal(localDayStart('2026-11-15').toISOString(), '2026-11-15T06:00:00.000Z');
  assert.equal(localDayEnd('2026-11-15').toISOString(), '2026-11-16T06:00:00.000Z');
  assert.equal(localDayEnd('2026-12-31').toISOString(), '2027-01-01T06:00:00.000Z');
  assert.equal(localDayEnd('2028-02-28').toISOString(), '2028-02-29T06:00:00.000Z');
  assert.equal(localDayStart('2028-02-29', 'America/Tegucigalpa').toISOString(), '2028-02-29T06:00:00.000Z');
});

test('con horario de verano el inicio del día sigue la hora local', () => {
  assert.equal(localDayStart('2026-07-01', 'America/New_York').toISOString(), '2026-07-01T04:00:00.000Z');
  assert.equal(localDayStart('2026-01-15', 'America/New_York').toISOString(), '2026-01-15T05:00:00.000Z');
  assert.equal(localDayStart('2026-11-15', 'UTC').toISOString(), '2026-11-15T00:00:00.000Z');
});

test('donde el reloj cambia a medianoche el día empieza en su primer instante local', () => {
  // Beirut adelanta de 00:00 a 01:00: el 29 empieza a las 01:00 local y el 28 dura 23 horas.
  assert.equal(localDayStart('2026-03-29', 'Asia/Beirut').toISOString(), '2026-03-28T22:00:00.000Z');
  assert.equal(localDayEnd('2026-03-28', 'Asia/Beirut').toISOString(), '2026-03-28T22:00:00.000Z');
  assert.equal(localDayStart('2026-03-28', 'Asia/Beirut').toISOString(), '2026-03-27T22:00:00.000Z');
  // Santiago atrasa de 00:00 a 23:00: el 5 de abril empieza después de repetir la hora 23 del 4.
  assert.equal(localDayStart('2026-04-05', 'America/Santiago').toISOString(), '2026-04-05T04:00:00.000Z');
});

test('una fecha que no existe o mal escrita no da rango', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '15-11-2026', '2026-1-5', '', null, 20261115]) {
    assert.equal(localDayStart(bad), null, String(bad));
    assert.equal(localDayEnd(bad), null, String(bad));
  }
});
