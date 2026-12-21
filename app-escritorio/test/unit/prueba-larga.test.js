import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CSV_COLUMNS,
  edgeMedians,
  median,
  parseOptions,
  slope,
  summaryText,
  toCsv,
  verdict,
} from '../../herramientas/prueba-larga/medicion.js';

test('parseOptions: valores por defecto y enteros mayores que 0', () => {
  assert.deepEqual(parseOptions([]), { hours: 12, saleSeconds: 5, executablePath: undefined, outputDir: '.' });
  assert.deepEqual(parseOptions(['--horas', '3', '--segundos', '2', '--ejecutable', 'app.exe', '--salida', 'out']), {
    hours: 3,
    saleSeconds: 2,
    executablePath: 'app.exe',
    outputDir: 'out',
  });
  for (const bad of ['0', '-1', '1.5', 'x', '', ' ', '1e3']) {
    assert.throws(() => parseOptions([`--horas=${bad}`]), /--horas tiene que ser un número entero mayor que 0/);
  }
  assert.throws(() => parseOptions(['--horas']), /Opción no reconocida o sin valor: --horas/);
  assert.throws(() => parseOptions(['--segundos', '0']), /--segundos tiene que ser/);
  assert.throws(() => parseOptions(['--minutos', '5']), /Opción no reconocida o sin valor: --minutos/);
  assert.throws(() => parseOptions(['extra']), /Opción no reconocida/);
});

test('median y slope', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
  assert.equal(
    slope([
      [0, 1],
      [1, 3],
      [2, 5],
    ]),
    2,
  );
  assert.equal(
    slope([
      [0, 5],
      [1, 5],
      [2, 5],
    ]),
    0,
  );
  assert.ok(
    Math.abs(
      slope([
        [0, 0.1],
        [0.5, 0.2],
        [1, 0.3],
      ]) - 0.2,
    ) < 1e-12,
  );
  assert.ok(Number.isNaN(slope([[1, 1]])));
  assert.ok(
    Number.isNaN(
      slope([
        [1, 1],
        [1, 2],
      ]),
    ),
  );
});

test('edgeMedians: primer y último décimo, con al menos uno', () => {
  assert.deepEqual(edgeMedians([5, 1, 1, 1, 1, 1, 1, 1, 1, 9]), { first: 5, last: 9 });
  const times = Array.from({ length: 30 }, (_, i) => i);
  assert.deepEqual(edgeMedians(times), { first: 1, last: 28 });
});

const sample = (hours, extra = {}) => ({
  elapsedHours: hours,
  rendererHeapMb: 4,
  mainHeapMb: 7,
  totalWorkingSetMb: 500,
  domNodes: 340,
  jsListeners: 65,
  ...extra,
});
const steady = Array.from({ length: 20 }, (_, i) => sample(i / 10));

test('verdict: pasa con la memoria estable y los tiempos iguales', () => {
  const result = verdict(steady, Array(100).fill(250), 0);
  assert.equal(result.passed, true);
  assert.equal(result.firstSaleMs, 250);
  assert.equal(result.lastSaleMs, 250);
});

test('verdict: solo cuenta la segunda mitad', () => {
  // Sube en la primera mitad (calentamiento) y después queda plana.
  const warm = steady.map((s, i) => ({ ...s, rendererHeapMb: i < 10 ? 2 + i : 12 }));
  assert.equal(verdict(warm, Array(10).fill(200), 0).passed, true);
});

test('verdict: no pasa si la memoria sube más que el límite por hora en la segunda mitad', () => {
  const leaking = steady.map((s) => ({ ...s, rendererHeapMb: 4 + s.elapsedHours * 1.2 }));
  const result = verdict(leaking, Array(10).fill(200), 0);
  assert.equal(result.passed, false);
  const check = result.checks.find((c) => c.label === 'Memoria JavaScript de la ventana');
  assert.ok(Math.abs(check.value - 1.2) < 1e-9);
  assert.equal(check.ok, false);
  const belowLimit = steady.map((s) => ({ ...s, rendererHeapMb: 4 + s.elapsedHours * 0.9 }));
  assert.equal(verdict(belowLimit, Array(10).fill(200), 0).passed, true);
  const nodes = steady.map((s) => ({ ...s, domNodes: 340 + s.elapsedHours * 100 }));
  assert.equal(verdict(nodes, Array(10).fill(200), 0).passed, false);
});

test('verdict: no pasa si la venta del final tarda más de 1.5 veces, ni con una venta fallida', () => {
  const times = [...Array(10).fill(200), ...Array(80).fill(250), ...Array(10).fill(301)];
  assert.equal(verdict(steady, times, 0).passed, false);
  const ok = [...Array(10).fill(200), ...Array(80).fill(250), ...Array(10).fill(300)];
  assert.equal(verdict(steady, ok, 0).passed, true);
  assert.equal(verdict(steady, ok, 1).passed, false);
});

test('verdict: sin muestras suficientes no pasa', () => {
  assert.equal(verdict([sample(0)], [200], 0).passed, false);
  assert.equal(verdict(steady, [], 0).passed, false);
});

test('toCsv y summaryText', () => {
  const csv = toCsv([{ minute: 0, elapsedHours: 1 / 3, sales: 2, medianSaleMs: null }]);
  const [head, row] = csv.trim().split('\n');
  assert.equal(head, CSV_COLUMNS.join(','));
  assert.equal(row.split(',').length, CSV_COLUMNS.length);
  assert.match(row, /^0,0\.333,2,/);
  const result = verdict(steady, Array(10).fill(200), 0);
  const text = summaryText({ samples: steady, saleTimes: Array(10).fill(200), result, startedAt: new Date(0), endedAt: new Date(3600000) });
  assert.match(text, /^Prueba de larga duración: Pasa/);
  assert.match(text, /Memoria JavaScript de la ventana: 4 → 4 MB/);
  assert.match(text, /Bien: Ventas que fallaron: 0 \(límite 0\)/);
  assert.match(text, /Bien: Memoria JavaScript de la ventana: 0 MB\/h \(límite 1\)/);
  assert.match(text, /primer 10 % 200 ms, último 10 % 200 ms/);
  assert.doesNotMatch(text, /—/);
});
