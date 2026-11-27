import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORTS,
  RANGE_ORDER,
  daysLeftText,
  formatCell,
  futureDay,
  futureMonth,
  lotCost,
  monthLabel,
  monthOptions,
  reportHelpKey,
  reportOf,
  resolvePeriod,
} from '../../src/renderer/js/shared/reports.js';
import { HELP_PAGES } from '../../src/renderer/js/help/pages.js';

const TODAY = '2026-12-31';

test('los 11 reportes de la propuesta, cada uno con su página de ayuda', () => {
  assert.equal(REPORTS.length, 11);
  assert.equal(new Set(REPORTS.map((r) => r.key)).size, 11);
  for (const r of REPORTS) {
    assert.match(r.key, /^[a-z-]+$/);
    assert.ok(
      HELP_PAGES.some((p) => p.key === reportHelpKey(r.key) && p.title === r.title),
      r.key,
    );
  }
  assert.deepEqual(
    REPORTS.filter((r) => !r.periodic).map((r) => r.key),
    ['inventario', 'por-vencer', 'por-acabarse'],
  );
  assert.equal(reportOf('ventas').title, 'Ventas');
  assert.equal(reportOf('no-existe'), null);
});

test('el periodo por día, por mes o por rango da los días locales que abarca', () => {
  assert.deepEqual(resolvePeriod({ mode: 'day', date: ' 2026-11-15 ' }, TODAY), {
    ok: true,
    from: '2026-11-15',
    to: '2026-11-15',
    label: '2026-11-15',
  });
  assert.deepEqual(resolvePeriod({ mode: 'month', month: '2026-02' }, TODAY), {
    ok: true,
    from: '2026-02-01',
    to: '2026-02-28',
    label: 'febrero de 2026 (2026-02-01 a 2026-02-28)',
  });
  assert.equal(resolvePeriod({ mode: 'month', month: '2028-02' }, '2028-03-01').to, '2028-02-29');
  assert.equal(resolvePeriod({ mode: 'month', month: '2026-12' }, TODAY).to, '2026-12-31');
  assert.equal(resolvePeriod({ mode: 'range', from: '2026-11-01', to: '2026-11-15' }, TODAY).label, '2026-11-01 a 2026-11-15');
  assert.equal(resolvePeriod({ mode: 'range', from: '2026-11-15', to: '2026-11-15' }, TODAY).label, '2026-11-15');
});

test('un periodo incompleto o al revés dice qué campo corregir', () => {
  const problem = (period) => {
    const r = resolvePeriod(period, TODAY);
    assert.equal(r.ok, false);
    return [r.field, r.message];
  };
  const noMode = ['mode', 'Elegir si el reporte es por día, por mes o por un rango de fechas.'];
  assert.deepEqual(problem(null), noMode);
  assert.deepEqual(problem({ mode: 'semana' }), noMode);
  assert.deepEqual(problem({ mode: 'day' }), ['date', 'Ingresar el día del reporte.']);
  assert.deepEqual(problem({ mode: 'day', date: '15/11/2026' }), [
    'date',
    'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.',
  ]);
  assert.deepEqual(problem({ mode: 'day', date: '1800-01-01' }), ['date', 'La fecha tiene que estar entre 1900-01-01 y 2100-12-31.']);
  assert.deepEqual(problem({ mode: 'month', month: '2026-00' }), ['month', 'Seleccionar el mes del reporte.']);
  assert.deepEqual(problem({ mode: 'month', month: 202611 }), ['month', 'Seleccionar el mes del reporte.']);
  assert.deepEqual(problem({ mode: 'month', month: '1800-01' }), ['month', 'Seleccionar el mes del reporte.']);
  assert.deepEqual(problem({ mode: 'range', from: '', to: '2026-11-01' }), ['from', 'Ingresar el primer día del rango.']);
  assert.deepEqual(problem({ mode: 'range', from: '2026-11-01', to: '2026-02-30' }), [
    'to',
    'La fecha 2026-02-30 no existe. Revisar el día y el mes.',
  ]);
  assert.deepEqual(problem({ mode: 'range', from: '2026-11-02', to: '2026-11-01' }), ['to', RANGE_ORDER]);
});

test('un periodo con días que todavía no pasaron se rechaza en el campo que los pide', () => {
  const today = '2026-11-27';
  const problem = (period) => {
    const r = resolvePeriod(period, today);
    return r.ok ? 'ok' : [r.field, r.message];
  };
  assert.equal(problem({ mode: 'day', date: today }), 'ok');
  assert.deepEqual(problem({ mode: 'day', date: '2026-11-28' }), ['date', futureDay(today)]);
  assert.equal(futureDay(today), 'La fecha no puede ser posterior a hoy, 2026-11-27. Elegir hoy o un día anterior.');
  assert.deepEqual(problem({ mode: 'range', from: '2026-11-28', to: '2026-11-29' }), ['from', futureDay(today)]);
  assert.deepEqual(problem({ mode: 'range', from: '2026-11-01', to: '2026-11-28' }), ['to', futureDay(today)]);
  assert.equal(problem({ mode: 'range', from: '2026-11-01', to: today }), 'ok');
  assert.equal(problem({ mode: 'month', month: '2026-11' }), 'ok');
  assert.deepEqual(problem({ mode: 'month', month: '2026-12' }), ['month', futureMonth(today)]);
  assert.equal(futureMonth(today), 'El mes no puede ser posterior al actual. Seleccionar noviembre de 2026 o un mes anterior.');
});

test('los meses para elegir van del actual hacia atrás y cruzan el año', () => {
  assert.deepEqual(monthOptions('2026-02-10', 3), [
    { value: '2026-02', label: 'febrero de 2026' },
    { value: '2026-01', label: 'enero de 2026' },
    { value: '2025-12', label: 'diciembre de 2025' },
  ]);
  assert.equal(monthOptions('2026-11-27').length, 60);
  assert.equal(monthLabel('nada'), '');
});

test('el valor al costo de un lote se redondea al centavo, también en negativo y con fracciones', () => {
  // 2.5 lb de un saco de 100 lb a L 1,500.00: L 37.50.
  assert.equal(lotCost(2500, 150000, 100000), 3750);
  // Una pastilla de una caja de 30 a L 100.00 vale 333.33 centavos: L 3.33. Dos valen 666.67: L 6.67.
  assert.equal(lotCost(1000, 10000, 30000), 333);
  assert.equal(lotCost(2000, 10000, 30000), 667);
  // Medio centavo se aleja de 0, en los dos sentidos.
  assert.equal(lotCost(500, 1, 1000), 1);
  assert.equal(lotCost(-500, 1, 1000), -1);
  assert.equal(lotCost(499, 1, 1000), 0);
  assert.equal(lotCost(-2500, 150000, 100000), -3750);
  assert.equal(lotCost(0, 999, 1000), 0);
  // Cifras grandes sin pasar por decimales flotantes.
  assert.equal(lotCost(9_000_000_000, 99_999, 1000), 899_991_000_000);
});

test('el plazo de un lote se dice en palabras', () => {
  assert.equal(daysLeftText(-1), 'Vencido hace 1 día');
  assert.equal(daysLeftText(-12), 'Vencido hace 12 días');
  assert.equal(daysLeftText(0), 'Vence hoy');
  assert.equal(daysLeftText(30), 'Vence en 30 días');
  assert.equal(daysLeftText(null), '');
});

test('cada celda sale con el formato único de su tipo (RD-25)', () => {
  const cell = (type, value, extra = {}, row = {}) => formatCell({ key: 'v', type, ...extra }, { v: value, ...row });
  assert.equal(cell('money', 125000), 'L 1,250.00');
  assert.equal(cell('money', -5), '-L 0.05');
  assert.equal(cell('signedMoney', 5000), '+L 50.00');
  assert.equal(cell('signedMoney', -5000), '-L 50.00');
  assert.equal(cell('balance', -1000), 'L 10.00 a favor');
  assert.equal(cell('balance', 700), 'L 7.00');
  assert.equal(cell('difference', 0), 'Cuadra');
  assert.equal(cell('quantity', 2500, { unitKey: 'u' }, { u: 'libra' }), '2.5 libras');
  assert.equal(cell('quantity', 1000, { unitKey: 'u' }, { u: 'libra' }), '1 libra');
  assert.equal(cell('quantity', -1000, { unitKey: 'u' }, { u: 'pastilla' }), '-1 pastilla');
  assert.equal(cell('quantity', 2000), '2');
  assert.equal(cell('count', 1250), '1,250');
  assert.equal(cell('date', '2026-11-15'), '2026-11-15');
  // 05:58 UTC del 17 es 11:58 PM del 16 en Honduras (RD-36).
  assert.equal(cell('date', '2026-11-17T05:58:00.000Z'), '2026-11-16');
  assert.equal(cell('datetime', '2026-11-17T05:58:00.000Z'), '2026-11-16 23:58');
  assert.equal(cell('time', '2026-11-17T05:58:00.000Z'), '23:58');
  assert.equal(cell('rate', 1250), '12.5 %');
  assert.equal(cell('daysLeft', 3), 'Vence en 3 días');
  assert.equal(cell('text', 'Agua'), 'Agua');
  assert.equal(cell('money', null), '');
  assert.equal(cell('date', null, { empty: 'Sin ventas' }), 'Sin ventas');
  assert.equal(cell('text', ''), '');
});
