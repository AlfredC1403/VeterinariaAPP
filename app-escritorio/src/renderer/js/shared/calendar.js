// Fechas del calendario como Date en UTC a medianoche, para que el huso horario no cambie el día.

export const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

// Columnas de la vista de meses: Flecha arriba y abajo saltan esta cantidad.
export const MONTH_COLUMNS = 3;

function pad(n) {
  return String(n).padStart(2, '0');
}

export function toIso(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

// null si el texto no es aaaa-mm-dd o la fecha no existe (2026-02-30).
export function fromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return toIso(date) === iso ? date : null;
}

// Años que acepta el calendario: más allá el título pasaría a "enero 10000" y ninguna fecha del negocio cae ahí.
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;
const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

export function inRange(date) {
  const year = date.getUTCFullYear();
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

// La fecha llevada al primer o último día permitido.
export function clampDate(date) {
  if (date.getUTCFullYear() < MIN_YEAR) return new Date(Date.UTC(MIN_YEAR, 0, 1));
  if (date.getUTCFullYear() > MAX_YEAR) return new Date(Date.UTC(MAX_YEAR, 11, 31));
  return date;
}

// Mensaje para una fecha escrita que no se entiende o no se acepta, o '' si está vacía o es válida.
export function dateTextError(text) {
  if (text === '') return '';
  const date = fromIso(text);
  if (date) return inRange(date) ? '' : `La fecha tiene que estar entre ${MIN_DATE} y ${MAX_DATE}.`;
  return /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? `La fecha ${text} no existe. Revisar el día y el mes.`
    : 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.';
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}

// Conserva el día; si el mes de destino es más corto, queda en su último día (31 de enero + 1 = 28 o 29 de febrero).
export function addMonths(date, months) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return d;
}

export function addYears(date, years) {
  return addMonths(date, years * 12);
}

export function monthTitle(date) {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

// Fecha que recibe el foco al presionar una tecla en la vista de días, o null si la tecla no mueve.
export function dayKeyTarget(date, { key, shiftKey = false }) {
  const step = shiftKey ? addYears : addMonths;
  const moves = {
    ArrowLeft: () => addDays(date, -1),
    ArrowRight: () => addDays(date, 1),
    ArrowUp: () => addDays(date, -7),
    ArrowDown: () => addDays(date, 7),
    PageUp: () => step(date, -1),
    PageDown: () => step(date, 1),
  };
  return moves[key]?.() ?? null;
}

// Lo mismo en la vista de meses: las flechas recorren los meses y Re Pág / Av Pág cambian de año.
export function monthKeyTarget(date, { key }) {
  const moves = {
    ArrowLeft: () => addMonths(date, -1),
    ArrowRight: () => addMonths(date, 1),
    ArrowUp: () => addMonths(date, -MONTH_COLUMNS),
    ArrowDown: () => addMonths(date, MONTH_COLUMNS),
    PageUp: () => addYears(date, -1),
    PageDown: () => addYears(date, 1),
  };
  return moves[key]?.() ?? null;
}

// Texto pegado en el campo de fecha: sin los espacios que trae al copiarlo de otro lado.
export function cleanPastedDate(text) {
  return String(text ?? '').trim();
}
