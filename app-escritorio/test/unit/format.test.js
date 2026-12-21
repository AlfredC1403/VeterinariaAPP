import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_QUANTITY_MILLI, parseQuantity } from '../../src/renderer/js/shared/quantity.js';
import { centsToPlain, MAX_MONEY_CENTS, parseMoney } from '../../src/renderer/js/shared/money.js';
import {
  formatCount,
  formatDate,
  formatDays,
  formatFileSize,
  formatMillimeters,
  formatDateTime,
  dateTimeParts,
  formatMoney,
  formatQuantity,
  formatQuantityWithUnit,
  formatSignedMoney,
  formatTime,
  pluralUnit,
  splitMoney,
  quantityToPlain,
  todayLocal,
} from '../../src/renderer/js/shared/format.js';

test('parseQuantity acepta enteros y hasta 3 decimales con punto', () => {
  assert.deepEqual(parseQuantity('2'), { ok: true, value: 2000 });
  assert.deepEqual(parseQuantity('2.5'), { ok: true, value: 2500 });
  assert.deepEqual(parseQuantity('0.125'), { ok: true, value: 125 });
  assert.deepEqual(parseQuantity(' 10.050 '), { ok: true, value: 10050 });
});

test('parseQuantity toma la coma como separador de miles, igual que parseMoney y formatQuantity', () => {
  assert.deepEqual(parseQuantity('1,000'), { ok: true, value: 1_000_000 });
  assert.deepEqual(parseQuantity('1,500.25'), { ok: true, value: 1_500_250 });
  assert.deepEqual(parseQuantity('12,345,678.5'), { ok: true, value: 12_345_678_500 });
  assert.equal(parseQuantity(formatQuantity(1234567)).value, 1234567);
  assert.equal(parseMoney('L 1,250.00').value, 125000);
});

test('una coma que no separa miles se rechaza en cantidades y montos, en vez de leer 1,5 como 15', () => {
  for (const bad of ['1,5', '12,34', '2,5', '1,50', '1,5000', ',500', '1,500,', '1,,500', '1,500,00']) {
    assert.match(parseQuantity(bad).error, /La coma solo separa miles/, bad);
    assert.match(parseMoney(bad).error, /La coma solo separa miles/, bad);
  }
  assert.match(parseMoney('L 12,5').error, /Para los centavos usar punto: 125.50/);
  assert.equal(parseQuantity('1,5', { allowFraction: false }).ok, false);
});

test('parseQuantity admite 0 solo si se pide (existencia mínima)', () => {
  assert.deepEqual(parseQuantity('0', { allowZero: true }), { ok: true, value: 0 });
  assert.deepEqual(parseQuantity('0.000', { allowZero: true }), { ok: true, value: 0 });
  assert.equal(parseQuantity('0').ok, false);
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

test('formatSignedMoney pone + a lo que sube y - a lo que baja, y nada al cero', () => {
  assert.equal(formatSignedMoney(5050), '+L 50.50');
  assert.equal(formatSignedMoney(-1), '-L 0.01');
  assert.equal(formatSignedMoney(-123456789), '-L 1,234,567.89');
  assert.equal(formatSignedMoney(0), 'L 0.00');
  assert.equal(formatSignedMoney(-0), 'L 0.00');
  assert.equal(formatSignedMoney(null), 'Sin dato');
});

test('formatQuantity quita ceros sobrantes y agrupa miles', () => {
  assert.equal(formatQuantity(2500), '2.5');
  assert.equal(formatQuantity(3000), '3');
  assert.equal(formatQuantity(1234567), '1,234.567');
  assert.equal(formatQuantity(-125), '-0.125');
  assert.equal(formatQuantityWithUnit(2500, ''), '2.5');
});

test('la unidad va en singular solo para 1', () => {
  assert.equal(formatQuantityWithUnit(1000, 'libra'), '1 libra');
  assert.equal(formatQuantityWithUnit(-1000, 'unidad'), '-1 unidad');
  assert.equal(formatQuantityWithUnit(2500, 'libra'), '2.5 libras');
  assert.equal(formatQuantityWithUnit(500, 'tableta'), '0.5 tabletas');
  assert.equal(formatQuantityWithUnit(3000, 'unidad'), '3 unidades');
  assert.equal(formatQuantityWithUnit(2000, 'dosis'), '2 dosis');
  assert.equal(formatQuantityWithUnit(0, 'frasco'), '0 frascos');
});

test('pluralUnit da el plural de la unidad sin número, para los textos de la pantalla', () => {
  assert.equal(pluralUnit('libra'), 'libras');
  assert.equal(pluralUnit('unidad'), 'unidades');
  assert.equal(pluralUnit('dosis'), 'dosis');
  assert.equal(pluralUnit(' frasco  de 100 ml '), 'frascos de 100 ml');
  assert.equal(pluralUnit('lb'), 'lb');
});

test('quantityToPlain da la cantidad sin miles para llenar un formulario', () => {
  assert.equal(quantityToPlain(1500000), '1500');
  assert.equal(quantityToPlain(100500), '100.5');
  assert.equal(quantityToPlain(125), '0.125');
  assert.equal(quantityToPlain(null), '');
  assert.equal(quantityToPlain(undefined), '');
});

test('centsToPlain da el monto sin L ni miles para llenar un formulario', () => {
  assert.equal(centsToPlain(125050), '1250.50');
  assert.equal(centsToPlain(5), '0.05');
  assert.equal(centsToPlain(-150), '-1.50');
  assert.equal(centsToPlain(null), '');
  assert.equal(centsToPlain(undefined), '');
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

test('dateTimeParts separa la fecha y la hora locales; una fecha sin hora queda sola', () => {
  assert.deepEqual(dateTimeParts('2026-11-10T02:30:00Z', 'America/Tegucigalpa'), ['2026-11-09', '20:30']);
  assert.deepEqual(dateTimeParts('2027-01-05'), ['2027-01-05']);
  assert.deepEqual(dateTimeParts(null), ['']);
  assert.equal(dateTimeParts('2026-11-16T05:59:00Z').join(' '), formatDateTime('2026-11-16T05:59:00Z'));
});

test('formatQuantityWithUnit pone en plural las unidades que agrega el administrador', () => {
  assert.equal(formatQuantityWithUnit(4000, 'galón'), '4 galones');
  assert.equal(formatQuantityWithUnit(1000, 'galón'), '1 galón');
  assert.equal(formatQuantityWithUnit(2500, 'sobre'), '2.5 sobres');
  assert.equal(formatQuantityWithUnit(2000, 'cruz'), '2 cruces');
  assert.equal(formatQuantityWithUnit(3000, 'bebé'), '3 bebés');
  assert.equal(formatQuantityWithUnit(2000, 'cóctel'), '2 cócteles');
  assert.equal(formatQuantityWithUnit(2000, 'lápiz'), '2 lápices');
  assert.equal(formatQuantityWithUnit(2000, 'blíster'), '2 blísteres');
});

test('formatQuantityWithUnit deja igual las abreviaturas y pone solo s a los préstamos', () => {
  assert.equal(formatQuantityWithUnit(2000, 'ml'), '2 ml');
  assert.equal(formatQuantityWithUnit(2500, 'kg'), '2.5 kg');
  assert.equal(formatQuantityWithUnit(3000, 'lb'), '3 lb');
  assert.equal(formatQuantityWithUnit(3000, 'g'), '3 g');
  assert.equal(formatQuantityWithUnit(2000, 'kit'), '2 kits');
  assert.equal(formatQuantityWithUnit(2000, 'spray'), '2 sprays');
  assert.equal(formatQuantityWithUnit(2000, 'sándwich'), '2 sándwiches');
  assert.equal(formatQuantityWithUnit(2000, 'tórax'), '2 tórax');
});

test('formatQuantityWithUnit pone en plural solo la primera palabra de la unidad', () => {
  assert.equal(formatQuantityWithUnit(2000, 'frasco de 100 ml'), '2 frascos de 100 ml');
  assert.equal(formatQuantityWithUnit(3000, 'galón de 4 litros'), '3 galones de 4 litros');
  assert.equal(formatQuantityWithUnit(1000, 'frasco de 100 ml'), '1 frasco de 100 ml');
});

test('formatCount agrupa miles', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1250), '1,250');
  assert.equal(formatCount(-1234567), '-1,234,567');
});

test('formatDays va en singular solo para 1 día', () => {
  assert.equal(formatDays(1), '1 día');
  assert.equal(formatDays(0), '0 días');
  assert.equal(formatDays(30), '30 días');
  assert.equal(formatDays(1500), '1,500 días');
  assert.equal(formatDays(null), 'Sin dato');
});

test('formatMillimeters pone la unidad mm', () => {
  assert.equal(formatMillimeters(80), '80 mm');
  assert.equal(formatMillimeters(58), '58 mm');
  assert.equal(formatMillimeters(undefined), 'Sin dato');
});

test('parseQuantity con required en false deja el campo vacío como null', () => {
  assert.deepEqual(parseQuantity('', { required: false }), { ok: true, value: null });
  assert.deepEqual(parseQuantity('   ', { required: false }), { ok: true, value: null });
  assert.equal(parseQuantity('0', { required: false }).error, 'La cantidad tiene que ser mayor que 0.');
  assert.equal(parseQuantity('2.5', { required: false }).value, 2500);
});

test('el máximo de la pantalla es el mismo que exporta cada tipo para la capa de datos', () => {
  assert.equal(parseMoney('999,999,999,999.99').value, MAX_MONEY_CENTS);
  assert.equal(parseMoney('1,000,000,000,000').ok, false);
  assert.equal(parseQuantity('99,999,999,999.999').value, MAX_QUANTITY_MILLI);
  assert.equal(parseQuantity('100,000,000,000').ok, false);
  assert.ok(Number.isSafeInteger(MAX_MONEY_CENTS) && Number.isSafeInteger(MAX_QUANTITY_MILLI));
});

test('cantidades en milésimas: 0.1 + 0.2 da exacto, sin el error del flotante', () => {
  assert.equal(parseQuantity('0.1').value + parseQuantity('0.2').value, parseQuantity('0.3').value);
  // Entrar 2 sacos de 100 lb y sacar 7.5 lb deja 192.5 lb (plan, Fase 4).
  assert.equal(formatQuantityWithUnit(2 * 100 * 1000 - parseQuantity('7.5').value, 'lb'), '192.5 lb');
});

test('montos grandes sin perder centavos', () => {
  assert.equal(formatMoney(999999999999), 'L 9,999,999,999.99');
  assert.equal(parseMoney('999999999999.99').value, 99999999999999);
  assert.equal(parseMoney('9999999999999').ok, false);
});

test('fechas cerca de medianoche en Honduras (UTC-6)', () => {
  assert.equal(formatDateTime('2026-11-16T05:59:00Z'), '2026-11-15 23:59');
  assert.equal(formatDateTime('2026-11-16T06:00:00Z'), '2026-11-16 00:00');
  assert.equal(todayLocal(undefined, new Date('2027-01-01T05:59:59Z')), '2026-12-31');
});

test('los formatos de número dicen Sin dato si falta el valor y no aceptan decimales sueltos', () => {
  assert.equal(formatQuantity(null), 'Sin dato');
  assert.equal(formatQuantity(undefined), 'Sin dato');
  assert.equal(formatCount(undefined), 'Sin dato');
  assert.equal(formatQuantityWithUnit(null, 'libra'), 'Sin dato');
  assert.throws(() => formatMoney(12.5), TypeError);
  assert.throws(() => formatMoney(Number.NaN), TypeError);
  assert.throws(() => formatMoney(1e22), TypeError);
  assert.throws(() => formatQuantity(2.5), TypeError);
  assert.throws(() => centsToPlain(0.5), TypeError);
  assert.equal(formatMoney(-1), '-L 0.01');
  assert.equal(formatMoney(0), 'L 0.00');
});

test('una fecha que no existe o no es fecha da vacío, y una fecha sin hora no muestra hora', () => {
  assert.equal(formatDate('xyz'), '');
  assert.equal(formatDate(new Date('x')), '');
  assert.equal(formatTime('xyz'), '');
  assert.equal(formatDate('2026-02-30'), '');
  assert.equal(formatDate('2026-13-45'), '');
  assert.equal(formatDate('2028-02-29'), '2028-02-29');
  assert.equal(formatTime('2026-11-15'), '');
  assert.equal(formatDateTime('2026-11-15'), '2026-11-15');
  assert.equal(formatDateTime('xyz'), '');
  assert.equal(formatDate(true), '');
  assert.equal(formatDate({}), '');
});

test('plurales: la mayúscula inicial se conserva y las tildes se ajustan', () => {
  assert.equal(formatQuantityWithUnit(2000, 'Libra'), '2 Libras');
  assert.equal(formatQuantityWithUnit(2000, 'Galón'), '2 Galones');
  assert.equal(formatQuantityWithUnit(2000, 'Frasco de 100 ml'), '2 Frascos de 100 ml');
  assert.equal(formatQuantityWithUnit(2000, 'lápiz'), '2 lápices');
  assert.equal(formatQuantityWithUnit(2000, 'francés'), '2 franceses');
});

test('plurales de unidades en mayúsculas, abreviadas, de una sílaba o con espacios de más', () => {
  assert.equal(formatQuantityWithUnit(2000, 'mes'), '2 meses');
  assert.equal(formatQuantityWithUnit(2000, 'país'), '2 países');
  assert.equal(formatQuantityWithUnit(2000, 'atún'), '2 atunes');
  assert.equal(formatQuantityWithUnit(2000, 'UNIDAD'), '2 UNIDADES');
  assert.equal(formatQuantityWithUnit(2000, 'KIT'), '2 KITS');
  assert.equal(formatQuantityWithUnit(2000, 'gal'), '2 gal');
  assert.equal(formatQuantityWithUnit(2000, 'und'), '2 und');
  assert.equal(formatQuantityWithUnit(2000, 'und.'), '2 und.');
  assert.equal(formatQuantityWithUnit(2000, 'pza'), '2 pza');
  assert.equal(formatQuantityWithUnit(2000, ' libra '), '2 libras');
  assert.equal(formatQuantityWithUnit(2000, 'frasco  de 100 ml'), '2 frascos de 100 ml');
  assert.equal(formatQuantityWithUnit(2000, ''), '2');
});

test('montos: negativos, números a medias, máximo y mensajes que dicen cómo corregir', () => {
  assert.deepEqual(parseMoney('-5'), { ok: false, error: 'El monto no puede ser negativo.' });
  assert.deepEqual(parseMoney('5.'), { ok: true, value: 500 });
  assert.deepEqual(parseMoney('.5'), { ok: true, value: 50 });
  assert.deepEqual(parseMoney('1,250.'), { ok: true, value: 125000 });
  assert.equal(parseMoney('.').ok, false);
  assert.equal(parseMoney('L').error, 'Ingresar el monto.');
  assert.equal(parseMoney(null).error, 'Ingresar el monto.');
  assert.match(parseMoney('9999999999999').error, /demasiado grande/);
  assert.deepEqual(parseMoney('000000000000001'), { ok: true, value: 100 });
  assert.match(parseMoney('1.255').error, /máximo 2 decimales/);
  assert.match(parseMoney('abc').error, /tiene que ser un número/);
});

test('cantidades: negativos, números a medias, máximo y productos por unidad', () => {
  assert.equal(parseQuantity('-1').error, 'La cantidad tiene que ser mayor que 0.');
  assert.equal(parseQuantity('-1', { allowZero: true }).error, 'La cantidad no puede ser negativa.');
  assert.deepEqual(parseQuantity('5.'), { ok: true, value: 5000 });
  assert.deepEqual(parseQuantity('.5'), { ok: true, value: 500 });
  assert.deepEqual(parseQuantity('99999999999.999'), { ok: true, value: 99999999999999 });
  assert.match(parseQuantity('999999999999').error, /demasiado grande/);
  assert.match(parseQuantity('1.2345').error, /máximo 3 decimales/);
  assert.match(parseQuantity('1,5', { allowFraction: false }).error, /por unidad/);
  assert.deepEqual(parseQuantity('3.000', { allowFraction: false }), { ok: true, value: 3000 });
  assert.equal(parseQuantity('abc', { allowFraction: false }).error, 'La cantidad tiene que ser un número entero.');
});

test('splitMoney separa el signo y la cifra para mostrar la L aparte, también en negativo', () => {
  assert.deepEqual(splitMoney(25893), { sign: '', amount: '258.93' });
  assert.deepEqual(splitMoney(-297), { sign: '-', amount: '2.97' });
  assert.deepEqual(splitMoney(-5), { sign: '-', amount: '0.05' });
  assert.deepEqual(splitMoney(0), { sign: '', amount: '0.00' });
  assert.deepEqual(splitMoney(-123456789), { sign: '-', amount: '1,234,567.89' });
  // Junta da lo mismo que formatMoney.
  for (const cents of [-297, 0, 125000]) {
    const { sign, amount } = splitMoney(cents);
    assert.equal(`${sign}L ${amount}`, formatMoney(cents));
  }
});

test('el tamaño de un archivo va en KB hasta 1 MB y en MB después, con un decimal', () => {
  assert.equal(formatFileSize(0), '0.0 KB');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(1024 * 1024 - 1), '1024.0 KB');
  assert.equal(formatFileSize(1024 * 1024), '1.0 MB');
  assert.equal(formatFileSize(13 * 1024 * 1024 + 400 * 1024), '13.4 MB');
  assert.equal(formatFileSize(null), formatFileSize(undefined));
});
