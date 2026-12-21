// Única fuente de formato para moneda, fechas, horas y cantidades (RD-25).
import { QUANTITY_SCALE } from './quantity.js';
import { splitScaled } from './scaled.js';

export const DEFAULT_TIME_ZONE = 'America/Tegucigalpa';
export const NO_DATA = 'Sin dato';
// Un valor de la configuración que el administrador todavía no escribió.
export const NOT_SET = 'Sin definir';

export function formatMoney(cents) {
  if (cents === null || cents === undefined) return NO_DATA;
  const { sign, whole, fraction } = splitScaled(cents, 100, 2);
  return `${sign}L ${whole}.${fraction}`;
}

// Monto que sube o baja algo, con su signo: +L 5.00, -L 5.00, y L 0.00 sin signo.
export function formatSignedMoney(cents) {
  if (cents === null || cents === undefined) return NO_DATA;
  return cents > 0 ? `+${formatMoney(cents)}` : formatMoney(cents);
}

// Signo y cifra sin la "L", para mostrar la "L" aparte: -297 da { sign: '-', amount: '2.97' }.
export function splitMoney(cents) {
  const { sign, whole, fraction } = splitScaled(cents, 100, 2);
  return { sign, amount: `${whole}.${fraction}` };
}

export function formatQuantity(milli) {
  if (milli === null || milli === undefined) return NO_DATA;
  const { sign, whole, fraction } = splitScaled(milli, QUANTITY_SCALE, 3);
  const trimmed = fraction.replace(/0+$/, '');
  return `${sign}${whole}${trimmed ? `.${trimmed}` : ''}`;
}

// Cantidad sin separador de miles, para llenar un campo de formulario: "1500" y no "1,500".
export const quantityToPlain = (milli) => (milli === null || milli === undefined ? '' : formatQuantity(milli).replaceAll(',', ''));

// Conteos enteros, como productos u operaciones: 1,250.
export function formatCount(n) {
  if (n === null || n === undefined) return NO_DATA;
  const { sign, whole } = splitScaled(n, 1, 0);
  return `${sign}${whole}`;
}

// Tamaño de un archivo en KB o MB (de 1024), con un decimal: "350.0 KB", "12.4 MB".
export function formatFileSize(bytes) {
  if (bytes === null || bytes === undefined) return NO_DATA;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Plazos en días: "1 día", "30 días".
export function formatDays(n) {
  if (n === null || n === undefined) return NO_DATA;
  return `${formatCount(n)} ${Math.abs(n) === 1 ? 'día' : 'días'}`;
}

// Medidas en milímetros, como el ancho del ticket: "80 mm".
export function formatMillimeters(n) {
  if (n === null || n === undefined) return NO_DATA;
  return `${formatCount(n)} mm`;
}

const WITHOUT_ACCENT = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' };
// Abreviaturas que se escriben igual en plural.
const ABBREVIATIONS = new Set(['cc', 'cm', 'g', 'gal', 'gr', 'kg', 'l', 'lb', 'lt', 'm', 'mg', 'ml', 'mm', 'oz', 'pza', 'u', 'ud', 'und']);

function pluralWord(word) {
  const lower = word.toLowerCase();
  if (ABBREVIATIONS.has(lower) || lower.endsWith('.') || !/[aeiouáéíóú]/.test(lower)) return word;
  const vowelGroups = lower.match(/[aeiouáéíóú]+/g).length;
  let plural;
  // Dosis o tórax no cambian; mes o país, de una sílaba o con tilde al final, llevan es.
  if (/[sx]$/.test(lower)) plural = vowelGroups === 1 || /[áéíóú][sx]$/.test(lower) ? `${lower}es` : lower;
  else if (/[aeiouáéíóú]y?$/.test(lower)) plural = `${lower}s`;
  else if (lower.endsWith('z')) plural = `${lower.slice(0, -1)}ces`;
  // Préstamos como kit o pack llevan solo s; las terminaciones del español llevan es.
  else if (!/(?:[lnrdj]|ch)$/.test(lower)) plural = `${lower}s`;
  else plural = `${lower}es`;
  // La tilde de la última sílaba se pierde al agregar una sílaba: galón, galones (país, países la conserva).
  if (plural.endsWith('es') && plural.length === lower.length + 2) {
    plural = plural.replace(/[áéóú](?=[^aeiouáéíóú]*es$)/, (vowel) => WITHOUT_ACCENT[vowel]);
  }
  if (word === word.toUpperCase()) return plural.toUpperCase();
  return word[0] === word[0].toUpperCase() ? plural[0].toUpperCase() + plural.slice(1) : plural;
}

// "libras", "unidades", "dosis", "galones", "frascos de 100 ml".
// Solo cambia la primera palabra: lo que sigue describe la unidad.
export function pluralUnit(unit) {
  const [first, ...rest] = String(unit ?? '')
    .trim()
    .split(/\s+/);
  return [pluralWord(first), ...rest].join(' ');
}

// "1 libra", "2.5 libras", "3 unidades".
export function formatQuantityWithUnit(milli, unit) {
  const name = String(unit ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (milli === null || milli === undefined || !name) return formatQuantity(milli);
  return `${formatQuantity(milli)} ${Math.abs(milli) === QUANTITY_SCALE ? name : pluralUnit(name)}`;
}

const formatters = new Map();

// Año, mes, día, hora y minuto locales de un instante, como texto de dos cifras (el año de cuatro).
export function zonedParts(date, timeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  const map = {};
  for (const part of formatter.formatToParts(date)) map[part.type] = part.value;
  return map;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

// Una fecha sin hora (como la del cierre de caja) ya es local: se muestra tal cual si existe.
function dateOnly(value) {
  const match = typeof value === 'string' ? DATE_ONLY.exec(value) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().startsWith(value) ? value : '';
}

function instant(value) {
  if (!(value instanceof Date) && typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Fecha local aaaa-mm-dd de un instante. Un valor que no es fecha da vacío.
export function formatDate(value, timeZone = DEFAULT_TIME_ZONE) {
  if (!value && value !== 0) return '';
  const local = dateOnly(value);
  if (local !== null) return local;
  const date = instant(value);
  if (!date) return '';
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatTime(value, timeZone = DEFAULT_TIME_ZONE) {
  if ((!value && value !== 0) || dateOnly(value) !== null) return '';
  const date = instant(value);
  if (!date) return '';
  const p = zonedParts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}

export function formatDateTime(value, timeZone = DEFAULT_TIME_ZONE) {
  return dateTimeParts(value, timeZone).join(' ');
}

// Fecha y hora por separado, para una celda en que la hora puede bajar de línea sin partir la fecha. Sin hora, solo la
// fecha.
export function dateTimeParts(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = formatDate(value, timeZone);
  const time = formatTime(value, timeZone);
  return time ? [date, time] : [date];
}

export function todayLocal(timeZone = DEFAULT_TIME_ZONE, now = new Date()) {
  return formatDate(now, timeZone);
}
