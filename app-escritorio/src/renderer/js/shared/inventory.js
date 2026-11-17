// Inventario: motivos, alertas y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
import { cleanText } from './items.js';
import { dateTextError, fromIso } from './calendar.js';

// Motivos de un ajuste. Dañado, perdido y vencido solo restan; el conteo suma o resta.
export const ADJUSTMENT_REASONS = { damaged: 'Dañado', lost: 'Perdido', expired: 'Vencido', count: 'Conteo' };
export const OUT_ONLY_REASONS = ['damaged', 'lost', 'expired'];

export const OPERATION_LABELS = {
  entry: 'Entrada de mercadería',
  adjustment: 'Ajuste',
  void: 'Anulación',
  sale: 'Venta',
  return: 'Devolución',
  unregistered_stock: 'Venta sin existencia',
  initial: 'Inventario inicial',
};
// Lo que se anula desde el historial del producto. Las ventas se anulan desde Ventas (Fase 5).
export const VOIDABLE_KINDS = ['entry', 'adjustment'];

export const NOTE_MAX = 300;
export const NO_EXPIRY = 'Sin vencimiento';
export const IN_ONLY_COUNT = 'Un producto dañado, perdido o vencido sale del inventario. Para sumar, elegir el motivo Conteo.';
export const OPERATION_REPEATED =
  'Esta operación ya se registró con otros datos. Volver a abrir el producto para ver la existencia actual.';
// La pantalla del producto distingue con este código que la operación a anular ya no se puede anular.
export const ALREADY_VOIDED = 'Esta operación ya se anuló. Volver a abrir el producto para ver el historial actual.';

export function noteProblem(value) {
  return cleanText(value).length > NOTE_MAX ? `La nota admite hasta ${NOTE_MAX} caracteres.` : '';
}

export function voidReasonProblem(value) {
  const text = cleanText(value);
  if (!text) return 'Escribir el motivo de la anulación, por ejemplo Se registró en el producto equivocado.';
  if (text.length > NOTE_MAX) return `El motivo admite hasta ${NOTE_MAX} caracteres.`;
  return '';
}

// Fecha de vencimiento de un lote. En una entrada no puede haber pasado: lo que llega vencido no se registra.
export function expiryDateProblem(value, { today, allowPast = false }) {
  const text = String(value ?? '').trim();
  if (!text) return 'Este producto lleva vencimiento: ingresar la fecha del lote.';
  const problem = dateTextError(text);
  if (problem) return problem;
  if (!allowPast && text < today) return `La fecha de vencimiento ya pasó (hoy es ${today}). Revisar la fecha del lote.`;
  return '';
}

const DAY_MS = 86_400_000;

// Días de una fecha aaaa-mm-dd a otra; negativo si la segunda es anterior.
export function daysBetween(from, to) {
  return Math.round((fromIso(to).getTime() - fromIso(from).getTime()) / DAY_MS);
}

// Semáforo de un lote: vencido, rojo (vence en los días de la alerta roja o menos), amarillo (hasta los de la amarilla) u ok.
export function expiryStatus(expiresOn, today, { warningDays, urgentDays }) {
  if (!expiresOn) return 'none';
  const days = daysBetween(today, expiresOn);
  if (days < 0) return 'expired';
  if (days <= urgentDays) return 'red';
  if (days <= warningDays) return 'yellow';
  return 'ok';
}

// Filtros de alerta de la lista de inventario.
export const ALERT_FILTERS = ['all', 'any', 'expired', 'red', 'yellow', 'low'];
