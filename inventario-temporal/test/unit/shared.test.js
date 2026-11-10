import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuantity, quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { centsFromDb, parseMoney } from '../../public/js/shared/money.js';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatQuantity,
  formatQuantityWithUnit,
  formatTime,
  todayLocal,
} from '../../public/js/shared/format.js';
import { daysBetween, expiryStatus } from '../../public/js/shared/expiry.js';

test('parseQuantity acepta enteros y hasta 3 decimales, con punto o coma', () => {
  assert.deepEqual(parseQuantity('2'), { ok: true, value: 2000 });
  assert.deepEqual(parseQuantity('2.5'), { ok: true, value: 2500 });
  assert.deepEqual(parseQuantity('0,125'), { ok: true, value: 125 });
  assert.deepEqual(parseQuantity(' 10.050 '), { ok: true, value: 10050 });
});

test('parseQuantity rechaza cero, negativos, vacío, texto y más de 3 decimales', () => {
  assert.equal(parseQuantity('0').error, 'La cantidad tiene que ser mayor que 0.');
  assert.equal(parseQuantity('0.000').ok, false);
  assert.equal(parseQuantity('-1').ok, false);
  assert.equal(parseQuantity('').error, 'Ingresar la cantidad.');
  assert.equal(parseQuantity(null).ok, false);
  assert.equal(parseQuantity('abc').ok, false);
  assert.equal(parseQuantity('1.2345').ok, false);
  assert.equal(parseQuantity('1e3').ok, false);
});

test('parseQuantity exige entero cuando el producto no admite fracciones', () => {
  assert.equal(parseQuantity('3', { allowFraction: false }).value, 3000);
  assert.equal(parseQuantity('3.000', { allowFraction: false }).value, 3000);
  assert.match(parseQuantity('2.5', { allowFraction: false }).error, /entera/);
  assert.match(parseQuantity('x', { allowFraction: false }).error, /entero/);
});

test('cantidades ida y vuelta con la base de datos sin perder precisión', () => {
  assert.equal(quantityFromDb('12.500'), 12500);
  assert.equal(quantityFromDb('-0.125'), -125);
  assert.equal(quantityFromDb('7'), 7000);
  assert.equal(quantityFromDb(null), 0);
  assert.equal(quantityToDb(12500), '12.500');
  assert.equal(quantityToDb(-125), '-0.125');
  assert.equal(quantityToDb(0), '0.000');
  assert.throws(() => quantityToDb(1.5));
  // 0.1 + 0.2 en milésimas da exacto, sin el error del flotante.
  assert.equal(parseQuantity('0.1').value + parseQuantity('0.2').value, parseQuantity('0.3').value);
});

test('parseMoney convierte a centavos enteros', () => {
  assert.deepEqual(parseMoney('125.50'), { ok: true, value: 12550 });
  assert.deepEqual(parseMoney('L 1,250.5'), { ok: true, value: 125050 });
  assert.deepEqual(parseMoney('0'), { ok: true, value: 0 });
  assert.deepEqual(parseMoney('', { required: false }), { ok: true, value: null });
  assert.equal(parseMoney('').error, 'Ingresar el monto.');
  assert.equal(parseMoney('1.234').ok, false);
  assert.equal(parseMoney('-5').ok, false);
  assert.equal(parseMoney('diez').ok, false);
});

test('centsFromDb lee el bigint de PostgreSQL como entero', () => {
  assert.equal(centsFromDb('4550'), 4550);
  assert.equal(centsFromDb(null), null);
  assert.throws(() => centsFromDb('1e30'));
});

test('montos con decimales se suman exactos en centavos', () => {
  assert.equal(parseMoney('0.10').value + parseMoney('0.20').value, parseMoney('0.30').value);
  assert.equal(parseMoney('19.99').value * 3, 5997);
});

test('formatMoney usa el formato L 1,250.00', () => {
  assert.equal(formatMoney(125000), 'L 1,250.00');
  assert.equal(formatMoney(5), 'L 0.05');
  assert.equal(formatMoney(-123456789), '-L 1,234,567.89');
  assert.equal(formatMoney(null), 'Sin dato');
});

test('formatQuantity quita ceros sobrantes y agrupa miles', () => {
  assert.equal(formatQuantity(2500), '2.5');
  assert.equal(formatQuantity(3000), '3');
  assert.equal(formatQuantity(1234567), '1,234.567');
  assert.equal(formatQuantity(-125), '-0.125');
  assert.equal(formatQuantityWithUnit(2500, 'libra'), '2.5 libra');
  assert.equal(formatQuantityWithUnit(2500, ''), '2.5');
});

test('fechas aaaa-mm-dd en la hora local de la sucursal', () => {
  const instant = '2026-11-10T02:30:00Z';
  assert.equal(formatDate(instant, 'America/Tegucigalpa'), '2026-11-09');
  assert.equal(formatTime(instant, 'America/Tegucigalpa'), '20:30');
  assert.equal(formatDateTime(instant, 'America/Tegucigalpa'), '2026-11-09 20:30');
  assert.equal(formatDate('2027-01-05'), '2027-01-05');
  assert.equal(formatDate(null), '');
  assert.equal(formatTime(''), '');
  assert.equal(formatDateTime(undefined), '');
  assert.equal(todayLocal('America/Tegucigalpa', new Date(instant)), '2026-11-09');
});

test('semáforo de vencimiento con los límites incluidos', () => {
  const limits = { yellowDays: 90, redDays: 30 };
  assert.equal(expiryStatus(null, '2026-11-10', limits), 'none');
  assert.equal(expiryStatus('2026-11-09', '2026-11-10', limits), 'expired');
  assert.equal(expiryStatus('2026-11-10', '2026-11-10', limits), 'red');
  assert.equal(expiryStatus('2026-12-10', '2026-11-10', limits), 'red');
  assert.equal(expiryStatus('2026-12-11', '2026-11-10', limits), 'yellow');
  assert.equal(expiryStatus('2027-02-08', '2026-11-10', limits), 'yellow');
  assert.equal(expiryStatus('2027-02-09', '2026-11-10', limits), 'green');
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
});
