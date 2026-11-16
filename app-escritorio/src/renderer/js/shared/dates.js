import { fromIso, toIso } from './calendar.js';
import { DEFAULT_TIME_ZONE, zonedParts } from './format.js';

// Minutos que la zona horaria va adelantada a UTC en ese instante (Honduras: -360).
function zoneOffsetMinutes(instant, timeZone) {
  const p = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

// Instante UTC en que empieza el día local aaaa-mm-dd de la sucursal (RD-36). null si la fecha no existe.
export function localDayStart(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = fromIso(value);
  if (!date) return null;
  // La segunda pasada toma el desfase del lado correcto cuando el reloj cambia a medianoche (Beirut, Santiago).
  const first = new Date(date.getTime() - zoneOffsetMinutes(date, timeZone) * 60_000);
  return new Date(date.getTime() - zoneOffsetMinutes(first, timeZone) * 60_000);
}

// Inicio del día siguiente: el final, sin incluirlo, de un rango que termina ese día.
export function localDayEnd(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = fromIso(value);
  if (!date) return null;
  return localDayStart(toIso(new Date(date.getTime() + 86_400_000)), timeZone);
}
