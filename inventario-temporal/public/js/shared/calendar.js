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

// Mensaje para una fecha escrita que no se entiende, o '' si está vacía o es válida.
export function dateTextError(text) {
  if (text === '' || fromIso(text)) return '';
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

// Días entre dos fechas aaaa-mm-dd, contando la primera y la última. Usa Date.parse y no fromIso
// porque Date.UTC cambia los años 0 a 99 por 1900 a 1999.
export function periodDays(from, to) {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
}
