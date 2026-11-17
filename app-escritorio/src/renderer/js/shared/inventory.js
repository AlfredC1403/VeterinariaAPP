// Inventario: motivos, alertas y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
import { cleanText } from './items.js';
import { fromIso, MAX_YEAR } from './calendar.js';
import { formatDays, formatQuantity } from './format.js';

// Motivos de un ajuste. Dañado, perdido y vencido solo restan; el conteo suma o resta.
export const ADJUSTMENT_REASONS = { damaged: 'Dañado', lost: 'Perdido', expired: 'Vencido', count: 'Conteo' };
export const OUT_ONLY_REASONS = ['damaged', 'lost', 'expired'];
export const DIRECTIONS = { out: 'Restar', in: 'Sumar' };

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
  const date = fromIso(text);
  if (!date) return 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.';
  if (date.getUTCFullYear() > MAX_YEAR) return `La fecha tiene que ser anterior a ${MAX_YEAR + 1}-01-01.`;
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

export const EXPIRY_LABELS = {
  expired: 'Vencido',
  red: 'Vence pronto',
  yellow: 'Por vencer',
  ok: 'Vigente',
  none: NO_EXPIRY,
};
export const LOW_LABEL = 'Por acabarse';

// "Vence hoy", "Faltan 12 días", "Venció hace 1 día".
export function daysLeftText(days) {
  if (days === 0) return 'Vence hoy';
  if (days > 0) return `Faltan ${formatDays(days)}`;
  return `Venció hace ${formatDays(-days)}`;
}

// Opciones del filtro Alerta de la lista de inventario; los valores son los que acepta la capa de datos.
export function alertFilterOptions({ warningDays, urgentDays, minQuantityMilli }) {
  const firstYellow = urgentDays + 1;
  return [
    { value: 'all', label: 'Todas las existencias' },
    { value: 'any', label: 'Con alguna alerta' },
    { value: 'expired', label: 'Vencidos' },
    { value: 'red', label: `Vencen en ${formatDays(urgentDays)} o menos` },
    {
      value: 'yellow',
      label: firstYellow === warningDays ? `Vencen en ${formatDays(warningDays)}` : `Vencen en ${firstYellow} a ${formatDays(warningDays)}`,
    },
    minQuantityMilli === null
      ? { value: 'low', label: 'Por acabarse (falta la cantidad mínima en Configuración)' }
      : { value: 'low', label: `Por acabarse: ${formatQuantity(minQuantityMilli)} o menos` },
  ];
}
export const ALERT_FILTERS = ['all', 'any', 'expired', 'red', 'yellow', 'low'];
