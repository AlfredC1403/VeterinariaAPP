import { addDays, dateTextError, fromIso, toIso } from './calendar.js';

// Días hacia atrás que se puede fechar una entrada o salida, contados desde el día en que se registra.
export const OPERATION_DATE_MAX_DAYS = 31;

export function earliestOperationDate(recordedOn) {
  return toIso(addDays(fromIso(recordedOn), -OPERATION_DATE_MAX_DAYS));
}

// Mensaje de validación de la fecha de la operación, o '' si está vacía (hoy) o es válida.
export function operationDateError(value, recordedOn) {
  if (!value) return '';
  if (typeof value !== 'string' || !fromIso(value)) return dateTextError(String(value));
  if (value > recordedOn) return 'La fecha de la operación no puede ser posterior a hoy. Elegir hoy o un día anterior.';
  const earliest = earliestOperationDate(recordedOn);
  if (value < earliest) {
    return `Solo se pueden registrar operaciones de los últimos ${OPERATION_DATE_MAX_DAYS} días. Elegir una fecha desde ${earliest}.`;
  }
  return '';
}
