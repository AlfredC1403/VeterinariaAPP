import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateOutput, sortForOutput } from '../../src/main/fefo.js';
import {
  alertFilterOptions,
  alertSummaryItems,
  attentionLabel,
  daysBetween,
  daysLeftText,
  expiryDateProblem,
  expiryStatus,
  noteProblem,
  voidReasonProblem,
} from '../../src/renderer/js/shared/inventory.js';

const lots = [
  { id: 3, expiresOn: null, stock: 5000 },
  { id: 1, expiresOn: '2027-03-01', stock: 2000 },
  { id: 2, expiresOn: '2026-12-01', stock: 1500 },
  { id: 4, expiresOn: '2026-12-01', stock: 0 },
  { id: 5, expiresOn: '2026-12-01', stock: 1000 },
];

test('FEFO ordena por vencimiento, a igual fecha el lote más antiguo, y los que no vencen al final', () => {
  assert.deepEqual(
    sortForOutput(lots).map((l) => l.id),
    [2, 4, 5, 1, 3],
  );
});

test('FEFO parte una salida en varios lotes con decimales exactos y salta los vacíos', () => {
  assert.deepEqual(allocateOutput(lots, 3250), {
    ok: true,
    allocations: [
      { lotId: 2, quantity: 1500, expiresOn: '2026-12-01' },
      { lotId: 5, quantity: 1000, expiresOn: '2026-12-01' },
      { lotId: 1, quantity: 750, expiresOn: '2027-03-01' },
    ],
  });
  assert.deepEqual(allocateOutput(lots, 9500).allocations.at(-1), { lotId: 3, quantity: 5000, expiresOn: null });
  assert.deepEqual(allocateOutput(lots, 9501), { ok: false, available: 9500 });
  assert.deepEqual(allocateOutput([], 1), { ok: false, available: 0 });
  // Un lote con existencia negativa no resta de lo disponible.
  assert.deepEqual(
    allocateOutput(
      [
        { id: 1, expiresOn: null, stock: -5 },
        { id: 2, expiresOn: null, stock: 3 },
      ],
      3,
    ).allocations,
    [{ lotId: 2, quantity: 3, expiresOn: null }],
  );
});

test('semáforo de vencimiento en los bordes de 90 y 30 días', () => {
  const days = { warningDays: 90, urgentDays: 30 };
  const today = '2026-11-15';
  const cases = [
    ['2027-02-14', 'ok', 91],
    ['2027-02-13', 'yellow', 90],
    ['2026-12-16', 'yellow', 31],
    ['2026-12-15', 'red', 30],
    ['2026-11-15', 'red', 0],
    ['2026-11-14', 'expired', -1],
  ];
  for (const [date, status, n] of cases) {
    assert.equal(expiryStatus(date, today, days), status, date);
    assert.equal(daysBetween(today, date), n, date);
  }
  assert.equal(expiryStatus(null, today, days), 'none');
  // Un año bisiesto y el cambio de mes.
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
});

test('avisos de fecha, nota y motivo', () => {
  const today = '2026-11-15';
  assert.equal(expiryDateProblem('2026-11-15', { today }), '');
  assert.equal(expiryDateProblem(' 2027-01-01 ', { today }), '');
  assert.match(expiryDateProblem('2026-11-14', { today }), /ya pasó \(hoy es 2026-11-15\)/);
  assert.equal(expiryDateProblem('2026-11-14', { today, allowPast: true }), '');
  assert.match(expiryDateProblem('', { today }), /ingresar la fecha del lote/);
  assert.match(expiryDateProblem('15/11/2026', { today }), /aaaa-mm-dd/);
  assert.match(expiryDateProblem('2101-01-01', { today }), /entre \d{4}-01-01 y 2100-12-31/);
  assert.equal(expiryDateProblem('2027-02-30', { today }), 'La fecha 2027-02-30 no existe. Revisar el día y el mes.');
  assert.equal(noteProblem('x'.repeat(300)), '');
  assert.equal(noteProblem(`${'x'.repeat(301)}`), 'La nota admite hasta 300 caracteres.');
  assert.equal(noteProblem(null), '');
  assert.match(voidReasonProblem('   '), /Escribir el motivo/);
  assert.equal(voidReasonProblem(' Error de factura '), '');
  assert.equal(voidReasonProblem('x'.repeat(301)), 'El motivo admite hasta 300 caracteres.');
});

test('textos de los días que faltan y de las opciones de alerta', () => {
  assert.deepEqual([0, 1, 12, 1250, -1, -3].map(daysLeftText), [
    'Vence hoy',
    'Falta 1 día',
    'Faltan 12 días',
    'Faltan 1,250 días',
    'Venció hace 1 día',
    'Venció hace 3 días',
  ]);
  const labels = (options) => options.map((o) => o.label);
  assert.deepEqual(labels(alertFilterOptions({ warningDays: 90, urgentDays: 30, minQuantityMilli: 2500 })), [
    'Todas las existencias',
    'Con alguna alerta',
    'Vencidos',
    'Vencen en 30 días o menos',
    'Vencen en 31 a 90 días',
    'Por acabarse: 2.5 o menos',
  ]);
  const short = labels(alertFilterOptions({ warningDays: 2, urgentDays: 1, minQuantityMilli: null }));
  assert.deepEqual(short.slice(3), ['Vencen en 1 día o menos', 'Vencen en 2 días', 'Agotados (falta la cantidad mínima en Configuración)']);
});

test('alertas de Inicio: texto en singular con 1 y la cantidad mínima en el de agotados', () => {
  const items = (counts, settings) =>
    alertSummaryItems({ ...counts, settings }).map((i) => `${i.count} ${i.label} (${i.alert}, ${i.tone})`);
  assert.deepEqual(items({ expired: 0, red: 1, yellow: 2, low: 1 }, { urgentDays: 30, warningDays: 90, minQuantityMilli: 2500 }), [
    '0 con lotes vencidos (expired, danger)',
    '1 vence en 30 días o menos (red, danger)',
    '2 vencen en 31 a 90 días (yellow, warning)',
    '1 agotado o con 2.5 o menos (low, warning)',
  ]);
  assert.deepEqual(items({ expired: 3, red: 0, yellow: 1, low: 2 }, { urgentDays: 1, warningDays: 2, minQuantityMilli: null }).slice(1), [
    '0 vencen en 1 día o menos (red, danger)',
    '1 vence en 2 días (yellow, warning)',
    '2 agotados (low, warning)',
  ]);
  assert.deepEqual([attentionLabel(1), attentionLabel(4)], ['producto requiere atención', 'productos requieren atención']);
});
