import { DEFAULT_TIME_ZONE } from './format.js';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

// Fecha aaaa-mm-dd que existe en el calendario, o null.
export function parseLocalDate(value) {
  const match = typeof value === 'string' ? DATE_ONLY.exec(value) : null;
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const utc = Date.UTC(year, month - 1, day);
  return new Date(utc).toISOString().startsWith(value) ? { year, month, day } : null;
}

const formatters = new Map();

// Minutos que la zona horaria va adelantada a UTC en ese instante (Honduras: -360).
function zoneOffsetMinutes(instant, timeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  const p = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, Number(part.value)]));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

// Instante UTC en que empieza el día local aaaa-mm-dd de la sucursal (RD-36). null si la fecha no existe.
export function localDayStart(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = parseLocalDate(value);
  if (!date) return null;
  const guess = new Date(Date.UTC(date.year, date.month - 1, date.day));
  return new Date(guess.getTime() - zoneOffsetMinutes(guess, timeZone) * 60_000);
}

// Inicio del día siguiente: el final, sin incluirlo, de un rango que termina ese día.
export function localDayEnd(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = parseLocalDate(value);
  if (!date) return null;
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + 1)).toISOString().slice(0, 10);
  return localDayStart(next, timeZone);
}
