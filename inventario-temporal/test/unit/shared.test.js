import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuantity, quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { centsFromDb, centsToPlain, parseMoney } from '../../public/js/shared/money.js';
import { describeAuditValue } from '../../public/js/shared/audit-format.js';
import {
  formatCount,
  formatDate,
  formatDateTime,
  formatMoney,
  formatQuantity,
  formatQuantityWithUnit,
  formatTime,
  todayLocal,
} from '../../public/js/shared/format.js';
import { daysBetween, daysLeftText, expiryFilterOptions, expiryStatus } from '../../public/js/shared/expiry.js';
import { initials, joinNames } from '../../public/js/shared/text.js';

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

test('centsToPlain da el monto sin L ni miles para el CSV y los formularios', () => {
  assert.equal(centsToPlain(125050), '1250.50');
  assert.equal(centsToPlain(5), '0.05');
  assert.equal(centsToPlain(-150), '-1.50');
  assert.equal(centsToPlain(null), '');
  assert.equal(centsToPlain(undefined), '');
});

test('la auditoría muestra montos, cantidades, roles y tipos con el formato de pantalla', () => {
  assert.equal(
    describeAuditValue({ product: 'Gasa', quantity: '1250.500', unitCostCents: 125050, reason: 'Compra', usedExpired: false }),
    'producto: Gasa · cantidad: 1,250.5 · costo: L 1,250.50 · motivo: Compra · incluye vencido: no',
  );
  assert.equal(describeAuditValue({ sale_price_cents: '4550', cost_cents: null, category_id: 'x' }), 'precio: L 45.50');
  assert.equal(
    describeAuditValue({ username: 'caja', role: 'cashier', active: true, id: 'x' }),
    'usuario: caja · rol: Cajero · activo: sí',
  );
  assert.equal(describeAuditValue({ role: 'admin' }), 'rol: Administrador');
  assert.equal(describeAuditValue({ role: 'superadmin' }), 'rol: Superadmin');
  assert.equal(describeAuditValue({ kind: 'output', voidId: 'x' }), 'tipo: Salida');
  assert.equal(describeAuditValue({ lowStockMin: 2500, expiryRedDays: 30 }), 'existencia mínima: 2.5 · aviso rojo (días): 30');
  assert.equal(describeAuditValue({ otro: 'x' }), 'otro: x');
  assert.equal(describeAuditValue(null), '');
  assert.equal(describeAuditValue({ occurredAt: '2026-11-10T17:30:00.000Z' }), 'registrada sin conexión el: 2026-11-10 11:30');
  assert.equal(
    describeAuditValue({ occurredAt: '2026-11-10T17:30:00.000Z' }, { timeZone: 'America/New_York' }),
    'registrada sin conexión el: 2026-11-10 12:30',
  );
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

test('initials toma la primera letra de las dos primeras palabras, con tildes y espacios de más', () => {
  assert.equal(initials('Ana López'), 'AL');
  assert.equal(initials('Luis'), 'L');
  assert.equal(initials('  maría   josé  pérez '), 'MJ');
  assert.equal(initials('Ángela Úbeda'), 'ÁÚ');
  assert.equal(initials('Ñoño\tíñigo'), 'ÑÍ');
  assert.equal(initials(''), '');
  assert.equal(initials('   '), '');
  assert.equal(initials(null), '');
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

test('daysLeftText dice cuánto falta o hace cuánto venció, en singular y plural', () => {
  assert.equal(daysLeftText(0), 'Vence hoy');
  assert.equal(daysLeftText(1), 'Falta 1 día');
  assert.equal(daysLeftText(45), 'Faltan 45 días');
  assert.equal(daysLeftText(-1), 'Venció hace 1 día');
  assert.equal(daysLeftText(-12), 'Venció hace 12 días');
});

test('el filtro de vencimientos nombra el período amarillo, y con un solo día no repite el número', () => {
  const label = (settings) => expiryFilterOptions(settings).find((o) => o.value === 'yellow').label;
  assert.equal(label({ expiryRedDays: 30, expiryYellowDays: 90 }), 'Vencen en 31 a 90 días');
  assert.equal(label({ expiryRedDays: 30, expiryYellowDays: 31 }), 'Vencen en 31 días');
  assert.deepEqual(
    expiryFilterOptions({ expiryRedDays: 30, expiryYellowDays: 90 }).map((o) => o.value),
    ['soon', 'expired', 'red', 'yellow', 'all'],
  );
});

test('joinNames une las sucursales con comas y "y" antes de la última', () => {
  assert.equal(joinNames([]), '');
  assert.equal(joinNames(['Principal']), 'Principal');
  assert.equal(joinNames(['Principal', 'Culuco']), 'Principal y Culuco');
  assert.equal(joinNames(['Principal', 'Culuco', 'El Carbón']), 'Principal, Culuco y El Carbón');
});
