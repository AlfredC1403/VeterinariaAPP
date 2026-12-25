import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatDate, formatDateTime, formatTime } from '../../src/renderer/js/shared/format.js';

// Carpeta fija para que los resultados no queden sueltos en el repositorio; está en .gitignore.
export const DEFAULT_OUTPUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'resultados');

// Con menos de una hora, el calentamiento de Chromium y la recolección de basura mueven la memoria más que una fuga.
export const MIN_VERDICT_HOURS = 1;

export const USAGE = `Uso: node herramientas/prueba-larga/correr.js [--horas 12] [--segundos 5] [--ejecutable ruta] [--salida carpeta]

  --horas       Cuánto dura la prueba, en horas. Acepta decimales, como 0.25. Por defecto 12.
  --segundos    Cada cuántos segundos se hace una venta, en segundos enteros. Por defecto 5.
  --ejecutable  Programa empaquetado que se abre. Sin esta opción se abre desde el código.
  --salida      Carpeta donde quedan el CSV y el resumen. Por defecto, herramientas/prueba-larga/resultados.

Sale con 0 si pasa, 1 si no pasa, 2 si no pudo correr o se interrumpió, y 3 si duró menos de ${MIN_VERDICT_HOURS} h y no da veredicto.`;

const NUMBER_RULES = {
  horas: { pattern: /^\d+(\.\d+)?$/, text: 'un número mayor que 0, como 12 o 0.25' },
  segundos: { pattern: /^\d+$/, text: 'un número entero mayor que 0' },
};

function parseError(error, argv) {
  const quoted = error.message.match(/'([^' ]+)/)?.[1] ?? '';
  if (error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') return `Argumento no reconocido: ${quoted}`;
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return `Opción no reconocida: ${quoted}`;
  const name = quoted.replace(/^--/, '');
  // parseArgs toma un valor que empieza con guion, como -3, por otra opción.
  const next = argv[argv.indexOf(quoted) + 1];
  if (NUMBER_RULES[name] && next?.startsWith('-')) return `--${name} tiene que ser ${NUMBER_RULES[name].text}.`;
  return `Falta el valor de ${quoted}.`;
}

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
        salida: { type: 'string', default: DEFAULT_OUTPUT_DIR },
      },
    }));
  } catch (error) {
    throw new Error(`${parseError(error, argv)}\n\n${USAGE}`);
  }
  const positive = (name) => {
    const text = values[name].trim();
    const { pattern, text: rule } = NUMBER_RULES[name];
    if (!pattern.test(text) || Number(text) <= 0) throw new Error(`--${name} tiene que ser ${rule}.\n\n${USAGE}`);
    return Number(text);
  };
  return { hours: positive('horas'), saleSeconds: positive('segundos'), executablePath: values.ejecutable, outputDir: values.salida };
}

// Nombre de los archivos con la fecha y hora local de inicio. Si ya existe uno igual se agrega -2, -3 y así.
export function outputBaseName(date, exists) {
  const seconds = String(date.getUTCSeconds()).padStart(2, '0');
  const base = `prueba-larga-${formatDate(date)}-${formatTime(date).replace(':', '')}${seconds}`;
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!exists(name)) return name;
  }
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

// Crecimiento aceptado cada 1000 ventas en la segunda mitad, igual con cualquier --segundos: 1.4 MB es menos de 1.5 KB por venta.
// La memoria de todos los procesos varía más por las cachés de Chromium y SQLite; un nodo que queda por venta suma 1000.
export const LIMITS = [
  { key: 'rendererHeapMb', label: 'Memoria JavaScript de la ventana', unit: 'MB', perThousandSales: 1.4 },
  { key: 'mainHeapMb', label: 'Memoria JavaScript del proceso principal', unit: 'MB', perThousandSales: 1.4 },
  { key: 'totalMemoryMb', label: 'Memoria de todos los procesos', unit: 'MB', perThousandSales: 14 },
  { key: 'domNodes', label: 'Nodos de la página', unit: 'nodos', perThousandSales: 40 },
  { key: 'jsListeners', label: 'Listeners de la página', unit: 'listeners', perThousandSales: 40 },
];

// La venta y el recorrido de pantallas del final pueden tardar hasta 1.5 veces lo que tardaban al principio.
export const SLOWDOWN_LIMIT = 1.5;

// Mediana del segundo y del último décimo de los tiempos. El primer décimo se descarta por el calentamiento de Chromium.
export function edgeMedians(times) {
  const size = Math.max(1, Math.floor(times.length / 10));
  return { first: median(times.slice(size, 2 * size)), last: median(times.slice(-size)) };
}

function slowdownCheck(label, times) {
  const { first, last } = edgeMedians(times);
  const value = last / first;
  return { label, value, limit: SLOWDOWN_LIMIT, unit: 'veces', ok: Number.isFinite(value) && value <= SLOWDOWN_LIMIT };
}

// Decide con lo que devuelve soak(). Una venta fallida no pasa aunque la corrida sea corta; sin fallas, una corrida de
// menos de MIN_VERDICT_HOURS no da veredicto, y una interrumpida tampoco.
export function verdict({ samples, saleTimes, visitTimes, failures, aborted }, { interrupted = false } = {}) {
  const second = samples.slice(Math.floor(samples.length / 2));
  const checks = LIMITS.map(({ key, label, unit, perThousandSales }) => {
    const value = slope(second.map((s) => [s.sales / 1000, s[key]]));
    return {
      label,
      value,
      limit: perThousandSales,
      unit: `${unit} cada 1000 ventas`,
      ok: Number.isFinite(value) && value <= perThousandSales,
    };
  });
  checks.push(slowdownCheck('Tiempo de venta del último 10 % contra el segundo', saleTimes));
  checks.push(slowdownCheck('Tiempo del recorrido de pantallas del último 10 % contra el segundo', visitTimes));
  checks.push({ label: 'Ventas que fallaron', value: failures.length, limit: 0, unit: '', ok: failures.length === 0 });
  const hours = samples.at(-1)?.elapsedHours ?? 0;
  let status;
  if (interrupted) status = { exitCode: 2, title: 'Interrumpida, sin veredicto' };
  else if (aborted || failures.length) status = { exitCode: 1, title: 'No pasa' };
  else if (hours < MIN_VERDICT_HOURS) status = { exitCode: 3, title: `Sin veredicto, duró menos de ${MIN_VERDICT_HOURS} h` };
  else if (checks.every((c) => c.ok)) status = { exitCode: 0, title: 'Pasa' };
  else status = { exitCode: 1, title: 'No pasa' };
  return { ...status, passed: status.exitCode === 0, checks, sale: edgeMedians(saleTimes), visit: edgeMedians(visitTimes) };
}

export const CSV_COLUMNS = [
  'minute',
  'elapsedHours',
  'sales',
  'rendererHeapMb',
  'rendererWorkingSetMb',
  'mainHeapMb',
  'mainRssMb',
  'totalMemoryMb',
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

const ms = (value) => (Number.isFinite(value) ? `${Math.round(value)} ms` : 'sin dato');

const MAX_FAILURES_LISTED = 50;

export function summaryText({ run, result, startedAt, endedAt }) {
  const { samples, saleTimes, visitTimes, failures, aborted } = run;
  const [start, end] = [samples[0], samples.at(-1)];
  const lines = [
    `Prueba de larga duración: ${result.title}`,
    `Desde ${formatDateTime(startedAt)} hasta ${formatDateTime(endedAt)}, ${saleTimes.length} ventas y ${samples.length} muestras.`,
  ];
  if (aborted) lines.push(`Se detuvo antes de tiempo: ${aborted}`);
  if (result.exitCode === 3) {
    lines.push(
      `Con menos de ${MIN_VERDICT_HOURS} h, el calentamiento de Chromium pesa más que una fuga: las revisiones son solo orientativas.`,
    );
  }
  if (result.exitCode === 2) lines.push('Las revisiones usan lo medido hasta la interrupción y son solo orientativas.');
  lines.push(
    '',
    'Memoria al inicio y al final:',
    ...LIMITS.map(({ key, label, unit }) => `  ${label}: ${number(start?.[key])} → ${number(end?.[key])} ${unit}`),
    '',
    `Tiempo de venta (mediana): segundo 10 % ${ms(result.sale.first)}, último 10 % ${ms(result.sale.last)}.`,
    `Recorridos de pantallas: ${visitTimes.length}. Mediana del segundo 10 % ${ms(result.visit.first)}, del último 10 % ${ms(result.visit.last)}.`,
    '',
    'Revisiones (la memoria, por la pendiente de la segunda mitad):',
    ...result.checks.map(
      (c) =>
        `  ${c.ok ? 'Bien' : 'Falla'}: ${c.label}: ${Number.isFinite(c.value) ? [number(c.value), c.unit].filter(Boolean).join(' ') : 'sin dato'} (límite ${c.limit})`,
    ),
  );
  if (failures.length) {
    lines.push('', 'Ventas que fallaron:', ...failures.slice(0, MAX_FAILURES_LISTED).map((f) => `  ${formatDateTime(f.at)}: ${f.message}`));
    if (failures.length > MAX_FAILURES_LISTED) lines.push(`  Y ${failures.length - MAX_FAILURES_LISTED} más.`);
  }
  return lines.join('\n') + '\n';
}
