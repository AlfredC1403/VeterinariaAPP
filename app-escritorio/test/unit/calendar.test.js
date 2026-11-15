import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  addMonths,
  addYears,
  clampDate,
  inRange,
  cleanPastedDate,
  dateTextError,
  dayKeyTarget,
  fromIso,
  monthKeyTarget,
  monthTitle,
  toIso,
} from '../../src/renderer/js/shared/calendar.js';

const d = (iso) => fromIso(iso);
const iso = (date) => (date ? toIso(date) : null);

test('fromIso acepta solo fechas que existen, en formato aaaa-mm-dd', () => {
  assert.equal(iso(d('2026-11-10')), '2026-11-10');
  assert.equal(iso(d('2028-02-29')), '2028-02-29');
  assert.equal(d('2026-02-30'), null);
  assert.equal(d('2026-13-01'), null);
  assert.equal(d('10/11/2026'), null);
  assert.equal(d(''), null);
  assert.equal(d(undefined), null);
});

test('dateTextError distingue una fecha que no existe de una mal escrita', () => {
  assert.equal(dateTextError(''), '');
  assert.equal(dateTextError('2028-02-29'), '');
  assert.equal(dateTextError('2026-02-29'), 'La fecha 2026-02-29 no existe. Revisar el día y el mes.');
  assert.equal(dateTextError('14/11/2026'), 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.');
});

test('addDays cruza meses y años', () => {
  assert.equal(iso(addDays(d('2026-12-31'), 1)), '2027-01-01');
  assert.equal(iso(addDays(d('2026-03-01'), -1)), '2026-02-28');
});

test('addMonths conserva el día o usa el último del mes', () => {
  assert.equal(iso(addMonths(d('2026-01-31'), 1)), '2026-02-28');
  assert.equal(iso(addMonths(d('2028-01-31'), 1)), '2028-02-29');
  assert.equal(iso(addMonths(d('2026-03-15'), -3)), '2025-12-15');
});

test('addYears salta de año; el 29 de febrero pasa al 28 si el año no es bisiesto', () => {
  assert.equal(iso(addYears(d('2026-11-10'), 3)), '2029-11-10');
  assert.equal(iso(addYears(d('2028-02-29'), 1)), '2029-02-28');
  assert.equal(iso(addYears(d('2026-06-01'), -1)), '2025-06-01');
});

test('monthTitle va en minúsculas con el año', () => {
  assert.equal(monthTitle(d('2026-09-10')), 'septiembre 2026');
});

test('dayKeyTarget: flechas por día y semana, Re Pág / Av Pág por mes y con Shift por año', () => {
  const base = d('2026-03-10');
  assert.equal(iso(dayKeyTarget(base, { key: 'ArrowLeft' })), '2026-03-09');
  assert.equal(iso(dayKeyTarget(base, { key: 'ArrowRight' })), '2026-03-11');
  assert.equal(iso(dayKeyTarget(base, { key: 'ArrowUp' })), '2026-03-03');
  assert.equal(iso(dayKeyTarget(base, { key: 'ArrowDown' })), '2026-03-17');
  assert.equal(iso(dayKeyTarget(base, { key: 'PageUp' })), '2026-02-10');
  assert.equal(iso(dayKeyTarget(base, { key: 'PageDown' })), '2026-04-10');
  assert.equal(iso(dayKeyTarget(base, { key: 'PageUp', shiftKey: true })), '2025-03-10');
  assert.equal(iso(dayKeyTarget(base, { key: 'PageDown', shiftKey: true })), '2027-03-10');
  assert.equal(dayKeyTarget(base, { key: 'Enter' }), null);
  assert.equal(dayKeyTarget(base, { key: 'a' }), null);
});

test('monthKeyTarget: flechas por mes y por fila de 3, Re Pág / Av Pág por año', () => {
  const base = d('2026-11-30');
  assert.equal(iso(monthKeyTarget(base, { key: 'ArrowLeft' })), '2026-10-30');
  assert.equal(iso(monthKeyTarget(base, { key: 'ArrowRight' })), '2026-12-30');
  assert.equal(iso(monthKeyTarget(base, { key: 'ArrowDown' })), '2027-02-28');
  assert.equal(iso(monthKeyTarget(base, { key: 'ArrowUp' })), '2026-08-30');
  assert.equal(iso(monthKeyTarget(base, { key: 'PageDown' })), '2027-11-30');
  assert.equal(iso(monthKeyTarget(base, { key: 'PageUp' })), '2025-11-30');
  assert.equal(monthKeyTarget(base, { key: 'Escape' }), null);
});

test('cleanPastedDate quita los espacios de los extremos', () => {
  assert.equal(cleanPastedDate('  2026-11-10 \n'), '2026-11-10');
  assert.equal(cleanPastedDate('2026-11-10'), '2026-11-10');
  assert.equal(cleanPastedDate(undefined), '');
});

test('el calendario acepta de 1900 a 2100: lo de afuera se lleva al borde y escrito da un mensaje con el rango', () => {
  assert.equal(inRange(d('1900-01-01')), true);
  assert.equal(inRange(d('2100-12-31')), true);
  assert.equal(inRange(d('1899-12-31')), false);
  assert.equal(inRange(d('2101-01-01')), false);
  assert.equal(iso(clampDate(addYears(d('2100-06-15'), 7900))), '2100-12-31');
  assert.equal(iso(clampDate(d('1899-12-31'))), '1900-01-01');
  assert.equal(iso(clampDate(d('2026-11-15'))), '2026-11-15');
  assert.equal(iso(clampDate(dayKeyTarget(d('2100-12-31'), { key: 'ArrowRight' }))), '2100-12-31');
  assert.equal(dateTextError('2101-01-01'), 'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.');
  assert.equal(dateTextError('1899-12-31'), 'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.');
  assert.equal(dateTextError('9999-12-31'), 'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.');
});
