import { parseArgs } from 'node:util';

export const USAGE = `Uso: node herramientas/prueba-larga/correr.js [--horas 12] [--segundos 5] [--ejecutable ruta] [--salida carpeta]

  --horas       Cuánto dura la prueba, en horas enteras. Por defecto 12.
  --segundos    Cada cuántos segundos se hace una venta. Por defecto 5.
  --ejecutable  Programa empaquetado que se abre. Sin esta opción se abre desde el código.
  --salida      Carpeta donde quedan el CSV y el resumen. Por defecto, la carpeta actual.

Sale con 0 si pasa, 1 si no pasa y 2 si no pudo correr.`;

// Lee las opciones de la línea de comandos. Lanza un Error con el texto para la persona si alguna no sirve.
export function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        horas: { type: 'string', default: '12' },
        segundos: { type: 'string', default: '5' },
        ejecutable: { type: 'string' },
        salida: { type: 'string', default: '.' },
      },
    }));
  } catch (error) {
    const name = error.message.match(/'(-[^' ]+)/)?.[1] ?? '';
    throw new Error(`Opción no reconocida o sin valor: ${name}\n\n${USAGE}`);
  }
  const positive = (name) => {
    const text = values[name].trim();
    if (!/^\d+$/.test(text) || Number(text) <= 0) throw new Error(`--${name} tiene que ser un número entero mayor que 0.\n\n${USAGE}`);
    return Number(text);
  };
  return { hours: positive('horas'), saleSeconds: positive('segundos'), executablePath: values.ejecutable, outputDir: values.salida };
}

export function median(values) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Pendiente de la recta de mínimos cuadrados que pasa por los puntos [x, y].
export function slope(points) {
  if (points.length < 2) return NaN;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  let numerator = 0;
  let denominator = 0;
  for (const [x, y] of points) {
    numerator += (x - meanX) * (y - meanY);
    denominator += (x - meanX) ** 2;
  }
  return denominator ? numerator / denominator : NaN;
}

// Crecimiento por hora aceptado en la segunda mitad. Una venta cada 5 s son 720 por hora, así que 1 MB/h es menos de
// 1.5 KB por venta. La memoria del sistema varía más por las cachés de Chromium y de SQLite: 10 MB/h son 120 MB en 12 h.
// Un nodo o un listener que queda por venta suma 720 por hora; 30 es el ruido de un aviso que sigue en pantalla.
export const LIMITS = [
  { key: 'rendererHeapMb', label: 'Memoria JavaScript de la ventana', unit: 'MB', perHour: 1 },
  { key: 'mainHeapMb', label: 'Memoria JavaScript del proceso principal', unit: 'MB', perHour: 1 },
  { key: 'totalWorkingSetMb', label: 'Memoria de todos los procesos', unit: 'MB', perHour: 10 },
  { key: 'domNodes', label: 'Nodos de la página', unit: 'nodos', perHour: 30 },
  { key: 'jsListeners', label: 'Listeners de la página', unit: 'listeners', perHour: 30 },
];

// La venta del final puede tardar hasta 1.5 veces lo que tardaba al principio.
export const SLOWDOWN_LIMIT = 1.5;

// Mediana del primer y del último décimo de los tiempos, con al menos uno en cada parte.
export function edgeMedians(times) {
  const size = Math.max(1, Math.floor(times.length / 10));
  return { first: median(times.slice(0, size)), last: median(times.slice(-size)) };
}

// Decide con las muestras de cada minuto y los tiempos de venta. Cada muestra lleva elapsedHours y las claves de LIMITS.
export function verdict(samples, saleTimes, failedSales) {
  const second = samples.slice(Math.floor(samples.length / 2));
  const checks = LIMITS.map(({ key, label, unit, perHour }) => {
    const value = slope(second.map((s) => [s.elapsedHours, s[key]]));
    return { label, value, limit: perHour, unit: `${unit}/h`, ok: Number.isFinite(value) && value <= perHour };
  });
  const { first, last } = edgeMedians(saleTimes);
  checks.push({
    label: 'Tiempo de venta del último 10 % contra el primero',
    value: last / first,
    limit: SLOWDOWN_LIMIT,
    unit: 'veces',
    ok: Number.isFinite(last / first) && last / first <= SLOWDOWN_LIMIT,
  });
  checks.push({ label: 'Ventas que fallaron', value: failedSales, limit: 0, unit: '', ok: failedSales === 0 });
  return { passed: checks.every((c) => c.ok), checks, firstSaleMs: first, lastSaleMs: last };
}

export const CSV_COLUMNS = [
  'minute',
  'elapsedHours',
  'sales',
  'rendererHeapMb',
  'rendererWorkingSetMb',
  'mainHeapMb',
  'mainRssMb',
  'totalWorkingSetMb',
  'domNodes',
  'jsListeners',
  'documents',
  'mainResources',
  'medianSaleMs',
  'visitMs',
];

export function toCsv(samples) {
  const cell = (value) => (typeof value === 'number' ? String(Math.round(value * 1000) / 1000) : (value ?? ''));
  return [CSV_COLUMNS.join(','), ...samples.map((s) => CSV_COLUMNS.map((c) => cell(s[c])).join(','))].join('\n') + '\n';
}

// Los conteos van sin decimales.
const number = (value, digits = 2) => (Number.isFinite(value) ? value.toFixed(Number.isInteger(value) ? 0 : digits) : 'sin dato');

export function summaryText({ samples, saleTimes, result, startedAt, endedAt }) {
  const [start, end] = [samples[0], samples.at(-1)];
  const lines = [
    `Prueba de larga duración: ${result.passed ? 'Pasa' : 'No pasa'}`,
    `Desde ${startedAt.toISOString()} hasta ${endedAt.toISOString()}, ${saleTimes.length} ventas y ${samples.length} muestras.`,
    '',
    'Memoria al inicio y al final:',
    ...LIMITS.map(({ key, label, unit }) => `  ${label}: ${number(start?.[key])} → ${number(end?.[key])} ${unit}`),
    '',
    `Tiempo de venta (mediana): primer 10 % ${number(result.firstSaleMs, 0)} ms, último 10 % ${number(result.lastSaleMs, 0)} ms.`,
    '',
    'Revisiones (la memoria, por la pendiente de la segunda mitad):',
    ...result.checks.map(
      (c) => `  ${c.ok ? 'Bien' : 'Falla'}: ${c.label}: ${[number(c.value), c.unit].filter(Boolean).join(' ')} (límite ${c.limit})`,
    ),
  ];
  return lines.join('\n') + '\n';
}
