// Única fuente de formato para moneda, fechas, horas y cantidades (RD-25).
import { QUANTITY_SCALE } from './quantity.js';

const DEFAULT_TIME_ZONE = 'America/Tegucigalpa';

function groupThousands(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatMoney(cents) {
  if (cents === null || cents === undefined) return 'Sin dato';
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = groupThousands(String(Math.floor(abs / 100)));
  const fraction = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}L ${whole}.${fraction}`;
}

export function formatQuantity(milli) {
  const negative = milli < 0;
  const abs = Math.abs(milli);
  const whole = groupThousands(String(Math.floor(abs / QUANTITY_SCALE)));
  const fraction = String(abs % QUANTITY_SCALE)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

// "1 libra", "2.5 libras", "3 unidades", "2 dosis".
function pluralUnit(unit, milli) {
  if (Math.abs(milli) === QUANTITY_SCALE || /s$/.test(unit)) return unit;
  return /[aeiou]$/.test(unit) ? `${unit}s` : `${unit}es`;
}

export function formatQuantityWithUnit(milli, unit) {
  return unit ? `${formatQuantity(milli)} ${pluralUnit(unit, milli)}` : formatQuantity(milli);
}

function parts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map = {};
  for (const part of formatter.formatToParts(date)) map[part.type] = part.value;
  return map;
}

// Fecha local aaaa-mm-dd de un instante.
export function formatDate(value, timeZone = DEFAULT_TIME_ZONE) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const p = parts(new Date(value), timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatTime(value, timeZone = DEFAULT_TIME_ZONE) {
  if (!value) return '';
  const p = parts(new Date(value), timeZone);
  return `${p.hour}:${p.minute}`;
}

export function formatDateTime(value, timeZone = DEFAULT_TIME_ZONE) {
  if (!value) return '';
  return `${formatDate(value, timeZone)} ${formatTime(value, timeZone)}`;
}

export function todayLocal(timeZone = DEFAULT_TIME_ZONE, now = new Date()) {
  return formatDate(now, timeZone);
}
