import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  CSV_COLUMNS,
  DEFAULT_OUTPUT_DIR,
  edgeMedians,
  median,
  outputBaseName,
  parseOptions,
  slope,
  summaryText,
  toCsv,
  verdict,
} from '../../herramientas/prueba-larga/medicion.js';

test('parseOptions: valores por defecto, horas con decimales y segundos enteros mayores que 0', () => {
  assert.deepEqual(parseOptions([]), { hours: 12, saleSeconds: 5, executablePath: undefined, outputDir: DEFAULT_OUTPUT_DIR });
  assert.ok(path.isAbsolute(DEFAULT_OUTPUT_DIR));
  assert.match(DEFAULT_OUTPUT_DIR, /herramientas[/\\]prueba-larga[/\\]resultados$/);
  assert.deepEqual(parseOptions(['--horas', '3', '--segundos', '2', '--ejecutable', 'app.exe', '--salida', 'out']), {
    hours: 3,
    saleSeconds: 2,
    executablePath: 'app.exe',
    outputDir: 'out',
  });
  assert.equal(parseOptions(['--horas', '0.25']).hours, 0.25);
  assert.equal(parseOptions(['--horas=1.5']).hours, 1.5);
  for (const bad of ['0', '0.0', '-1', '.5', '1.', 'x', '', ' ', '1e3']) {
    assert.throws(() => parseOptions([`--horas=${bad}`]), /--horas tiene que ser un número mayor que 0, como 12 o 0\.25\./);
  }
  for (const bad of ['0', '1.5', '-2']) {
    assert.throws(() => parseOptions([`--segundos=${bad}`]), /--segundos tiene que ser un número entero mayor que 0\./);
  }
});

test('parseOptions: cada error de la línea de comandos nombra lo que falló', () => {
  assert.throws(() => parseOptions(['--horas']), /^Error: Falta el valor de --horas\./);
  assert.throws(() => parseOptions(['--segundos', '-3']), /^Error: --segundos tiene que ser un número entero mayor que 0\./);
  assert.throws(() => parseOptions(['--horas', '-0.5']), /^Error: --horas tiene que ser un número mayor que 0/);
  assert.throws(() => parseOptions(['--salida', '-x']), /^Error: Falta el valor de --salida\./);
  assert.throws(() => parseOptions(['--minutos', '5']), /^Error: Opción no reconocida: --minutos\n/);
  assert.throws(() => parseOptions(['extra']), /^Error: Argumento no reconocido: extra\n/);
  assert.throws(() => parseOptions(['extra']), /Uso: node herramientas/);
});

test('outputBaseName: fecha y hora local de la sucursal con segundos, y sufijo si ya existe', () => {
  // 2026-12-21 18:05:09 UTC son las 12:05:09 en Honduras.
  const date = new Date(Date.UTC(2026, 11, 21, 18, 5, 9));
  assert.equal(
    outputBaseName(date, () => false),
    'prueba-larga-2026-12-21-120509',
  );
  const taken = new Set(['prueba-larga-2026-12-21-120509', 'prueba-larga-2026-12-21-120509-2']);
  assert.equal(
    outputBaseName(date, (name) => taken.has(name)),
    'prueba-larga-2026-12-21-120509-3',
  );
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

test('edgeMedians: segundo y último décimo, con al menos uno; el primero es calentamiento', () => {
  assert.deepEqual(edgeMedians([900, 5, 1, 1, 1, 1, 1, 1, 1, 9]), { first: 5, last: 9 });
  const times = Array.from({ length: 30 }, (_, i) => i);
  assert.deepEqual(edgeMedians(times), { first: 4, last: 28 });
  assert.ok(Number.isNaN(edgeMedians([200]).first));
});

// Una venta cada 5 s: 720 por hora.
const sample = (hours, extra = {}) => ({
  elapsedHours: hours,
  sales: Math.round(hours * 720),
  rendererHeapMb: 4,
  mainHeapMb: 7,
  totalMemoryMb: 500,
  domNodes: 340,
  jsListeners: 65,
  ...extra,
});
const steady = Array.from({ length: 21 }, (_, i) => sample(i / 10));
const runOf = (samples, extra = {}) => ({
  samples,
  saleTimes: Array(100).fill(250),
  visitTimes: Array(20).fill(900),
  failures: [],
  aborted: null,
  ...extra,
});

test('verdict: pasa con la memoria estable y los tiempos iguales', () => {
  const result = verdict(runOf(steady));
  assert.equal(result.passed, true);
  assert.equal(result.exitCode, 0);
  assert.equal(result.title, 'Pasa');
  assert.deepEqual(result.sale, { first: 250, last: 250 });
  assert.deepEqual(result.visit, { first: 900, last: 900 });
});

test('verdict: solo cuenta la segunda mitad', () => {
  // Sube en la primera mitad (calentamiento) y después queda plana.
  const warm = steady.map((s, i) => ({ ...s, rendererHeapMb: i < 10 ? 2 + i : 12 }));
  assert.equal(verdict(runOf(warm)).passed, true);
});

test('verdict: no pasa si la memoria sube más que el límite cada 1000 ventas en la segunda mitad', () => {
  // 1.2 MB por hora con 720 ventas por hora son 1.67 MB cada 1000 ventas.
  const leaking = steady.map((s) => ({ ...s, rendererHeapMb: 4 + s.elapsedHours * 1.2 }));
  const result = verdict(runOf(leaking));
  assert.equal(result.passed, false);
  assert.equal(result.exitCode, 1);
  const check = result.checks.find((c) => c.label === 'Memoria JavaScript de la ventana');
  assert.ok(Math.abs(check.value - 1.2 / 0.72) < 1e-9);
  assert.equal(check.unit, 'MB cada 1000 ventas');
  assert.equal(check.ok, false);
  const belowLimit = steady.map((s) => ({ ...s, rendererHeapMb: 4 + s.elapsedHours * 0.9 }));
  assert.equal(verdict(runOf(belowLimit)).passed, true);
  const nodes = steady.map((s) => ({ ...s, domNodes: 340 + s.elapsedHours * 100 }));
  assert.equal(verdict(runOf(nodes)).passed, false);
});

test('verdict: el límite es por venta, igual con una venta cada 5 s o cada 30 s', () => {
  // La misma fuga de 1.5 KB por venta: con 720 ventas por hora son 1.05 MB/h, con 120 son 0.18 MB/h.
  const leak = (salesPerHour, kbPerSale) =>
    steady.map((s) => {
      const sales = Math.round(s.elapsedHours * salesPerHour);
      return { ...s, sales, rendererHeapMb: 4 + (sales * kbPerSale) / 1024 };
    });
  assert.equal(verdict(runOf(leak(720, 1.5))).passed, false);
  assert.equal(verdict(runOf(leak(120, 1.5))).passed, false);
  assert.equal(verdict(runOf(leak(720, 1.2))).passed, true);
  assert.equal(verdict(runOf(leak(120, 1.2))).passed, true);
});

test('verdict: no pasa si la venta o el recorrido de pantallas del final tardan más de 1.5 veces', () => {
  const times = [...Array(10).fill(900), ...Array(10).fill(200), ...Array(70).fill(250), ...Array(10).fill(301)];
  assert.equal(verdict(runOf(steady, { saleTimes: times })).passed, false);
  // El primer décimo lento por el calentamiento no cuenta.
  const ok = [...Array(10).fill(900), ...Array(10).fill(200), ...Array(70).fill(250), ...Array(10).fill(300)];
  assert.equal(verdict(runOf(steady, { saleTimes: ok })).passed, true);
  const slowVisits = verdict(runOf(steady, { visitTimes: [...Array(18).fill(900), 1400, 1400] }));
  assert.equal(slowVisits.passed, false);
  const visitCheck = slowVisits.checks.find((c) => c.label.startsWith('Tiempo del recorrido de pantallas'));
  assert.ok(Math.abs(visitCheck.value - 1400 / 900) < 1e-9);
  assert.equal(visitCheck.ok, false);
  assert.equal(verdict(runOf(steady, { visitTimes: [] })).passed, false);
});

test('verdict: una venta fallida o la parada por cinco fallas no pasan, aunque la corrida sea corta', () => {
  const failure = { at: new Date(), message: 'Timeout 15000ms exceeded.' };
  assert.equal(verdict(runOf(steady, { failures: [failure] })).exitCode, 1);
  const short = steady.slice(0, 5);
  assert.equal(verdict(runOf(short, { failures: [failure] })).exitCode, 1);
  const aborted = verdict(runOf(short, { failures: Array(5).fill(failure), aborted: 'Cinco ventas seguidas fallaron.' }));
  assert.equal(aborted.exitCode, 1);
  assert.equal(aborted.title, 'No pasa');
});

test('verdict: con menos de 1 h o interrumpida no da veredicto', () => {
  const short = Array.from({ length: 12 }, (_, i) => sample(i / 60));
  const result = verdict(runOf(short));
  assert.equal(result.exitCode, 3);
  assert.equal(result.passed, false);
  assert.equal(result.title, 'Sin veredicto, duró menos de 1 h');
  const leaking = short.map((s) => ({ ...s, rendererHeapMb: 4 + s.elapsedHours * 50 }));
  assert.equal(verdict(runOf(leaking)).exitCode, 3);
  assert.equal(verdict(runOf(steady), { interrupted: true }).exitCode, 2);
  assert.equal(verdict(runOf([])).exitCode, 3);
});

test('toCsv y summaryText', () => {
  const csv = toCsv([{ minute: 0, elapsedHours: 1 / 3, sales: 2, medianSaleMs: null }]);
  const [head, row] = csv.trim().split('\n');
  assert.equal(head, CSV_COLUMNS.join(','));
  assert.equal(row.split(',').length, CSV_COLUMNS.length);
  assert.match(row, /^0,0\.333,2,/);
  const run = runOf(steady, { saleTimes: Array(10).fill(200) });
  const result = verdict(run);
  // 15:00 y 16:00 UTC son las 09:00 y las 10:00 en Honduras.
  const text = summaryText({ run, result, startedAt: new Date(Date.UTC(2026, 11, 21, 15)), endedAt: new Date(Date.UTC(2026, 11, 21, 16)) });
  assert.match(text, /^Prueba de larga duración: Pasa\n/);
  assert.match(text, /Desde 2026-12-21 09:00 hasta 2026-12-21 10:00, 10 ventas y 21 muestras\./);
  assert.match(text, /Memoria JavaScript de la ventana: 4 → 4 MB/);
  assert.match(text, /Bien: Ventas que fallaron: 0 \(límite 0\)/);
  assert.match(text, /Bien: Memoria JavaScript de la ventana: 0 MB cada 1000 ventas \(límite 1\.4\)/);
  assert.match(text, /segundo 10 % 200 ms, último 10 % 200 ms/);
  assert.match(text, /Recorridos de pantallas: 20\. Mediana del segundo 10 % 900 ms, del último 10 % 900 ms\./);
  assert.doesNotMatch(text, /—|orientativas|Ventas que fallaron:\n/);
});

test('summaryText: guarda el motivo de la parada y los mensajes de las ventas fallidas', () => {
  const failures = Array.from({ length: 53 }, (_, i) => ({ at: new Date(Date.UTC(2026, 11, 21, 15, i)), message: `Falla ${i}` }));
  const run = runOf(steady.slice(0, 3), { failures, aborted: 'Cinco ventas seguidas fallaron. La última: Falla 52' });
  const text = summaryText({ run, result: verdict(run), startedAt: new Date(0), endedAt: new Date(0) });
  assert.match(text, /^Prueba de larga duración: No pasa\n/);
  assert.match(text, /Se detuvo antes de tiempo: Cinco ventas seguidas fallaron\. La última: Falla 52/);
  assert.match(text, /Falla: Ventas que fallaron: 53 \(límite 0\)/);
  assert.match(text, /Ventas que fallaron:\n {2}2026-12-21 09:00: Falla 0\n/);
  assert.match(text, /2026-12-21 09:49: Falla 49\n {2}Y 3 más\.\n$/);
  assert.doesNotMatch(text, /Falla 50/);
});

test('summaryText: explica por qué no hay veredicto en una corrida corta o interrumpida', () => {
  const short = runOf(Array.from({ length: 12 }, (_, i) => sample(i / 60)));
  const text = summaryText({ run: short, result: verdict(short), startedAt: new Date(0), endedAt: new Date(0) });
  assert.match(text, /^Prueba de larga duración: Sin veredicto, duró menos de 1 h\n/);
  assert.match(text, /calentamiento de Chromium pesa más que una fuga: las revisiones son solo orientativas/);
  const stopped = summaryText({ run: short, result: verdict(short, { interrupted: true }), startedAt: new Date(0), endedAt: new Date(0) });
  assert.match(stopped, /^Prueba de larga duración: Interrumpida, sin veredicto\n/);
  assert.match(stopped, /hasta la interrupción y son solo orientativas/);
  const empty = runOf([sample(0)], { visitTimes: [] });
  const noData = summaryText({ run: empty, result: verdict(empty), startedAt: new Date(0), endedAt: new Date(0) });
  assert.match(noData, /Recorridos de pantallas: 0\. Mediana del segundo 10 % sin dato, del último 10 % sin dato\./);
  assert.match(noData, /Falla: Memoria JavaScript de la ventana: sin dato \(límite 1\.4\)/);
  assert.match(noData, /Falla: Tiempo del recorrido de pantallas del último 10 % contra el segundo: sin dato \(límite 1\.5\)/);
});
