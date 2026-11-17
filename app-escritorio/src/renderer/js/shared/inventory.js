// Inventario: motivos, alertas y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
import { cleanText } from './items.js';
import { dateTextError, fromIso } from './calendar.js';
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
// Productos de una sola entrada de mercadería: la pantalla no crece sin límite.
export const ENTRY_LINES_MAX = 20;
export const NO_EXPIRY = 'Sin vencimiento';
export const IN_ONLY_COUNT = 'Un producto dañado, perdido o vencido sale del inventario. Para sumar, elegir el motivo Conteo.';
export const OPERATION_REPEATED =
  'Esta operación ya se registró con otros datos. Volver a abrir el producto para ver la existencia actual.';
// La pantalla del producto distingue con este código que la operación a anular ya no se puede anular.
export const NOT_EXPIRED_LOT = 'Ese lote todavía no está vencido. Elegir un lote vencido o cambiar el motivo.';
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

export const EXPIRY_LABELS = {
  expired: 'Vencido',
  red: 'Vence pronto',
  yellow: 'Por vencer',
  ok: 'Vigente',
  none: NO_EXPIRY,
};
export const LOW_LABEL = 'Por acabarse';
export const OUT_OF_STOCK_LABEL = 'Agotado';

// "Vence hoy", "Falta 1 día", "Faltan 12 días", "Venció hace 1 día".
export function daysLeftText(days) {
  if (days === 0) return 'Vence hoy';
  if (days === 1) return 'Falta 1 día';
  if (days > 0) return `Faltan ${formatDays(days)}`;
  return `Venció hace ${formatDays(-days)}`;
}

// Días de la alerta amarilla: "31 a 90 días", o "2 días" cuando es uno solo.
function yellowRange({ urgentDays, warningDays }) {
  const first = urgentDays + 1;
  return first === warningDays ? formatDays(warningDays) : `${first} a ${formatDays(warningDays)}`;
}

// Opciones del filtro Alerta de la lista de inventario; los valores son los que acepta la capa de datos.
export function alertFilterOptions({ warningDays, urgentDays, minQuantityMilli }) {
  return [
    { value: 'all', label: 'Todas las existencias' },
    { value: 'any', label: 'Con alguna alerta' },
    { value: 'expired', label: 'Vencidos' },
    { value: 'red', label: `Vencen en ${formatDays(urgentDays)} o menos` },
    {
      value: 'yellow',
      label: `Vencen en ${yellowRange({ urgentDays, warningDays })}`,
    },
    minQuantityMilli === null
      ? { value: 'low', label: 'Agotados (falta la cantidad mínima en Configuración)' }
      : { value: 'low', label: `Por acabarse: ${formatQuantity(minQuantityMilli)} o menos` },
  ];
}
// Filtros de alerta de la lista de inventario.
export const ALERT_FILTERS = ['all', 'any', 'expired', 'red', 'yellow', 'low'];

// Alertas de Inicio, con lo que cuenta cada una y el filtro de Inventario que la muestra. El texto va en singular con 1:
// "1 vence en 30 días o menos", "2 vencen en 30 días o menos".
export function alertSummaryItems({ expired, red, yellow, low, settings }) {
  const { urgentDays, warningDays, minQuantityMilli } = settings;
  const verb = (n) => (n === 1 ? 'vence' : 'vencen');
  const yellowDays = yellowRange({ urgentDays, warningDays });
  const out = (n) => (n === 1 ? 'agotado' : 'agotados');
  return [
    { alert: 'expired', count: expired, label: 'con lotes vencidos', tone: 'danger' },
    { alert: 'red', count: red, label: `${verb(red)} en ${formatDays(urgentDays)} o menos`, tone: 'danger' },
    { alert: 'yellow', count: yellow, label: `${verb(yellow)} en ${yellowDays}`, tone: 'warning' },
    {
      alert: 'low',
      count: low,
      label: minQuantityMilli === null ? out(low) : `${out(low)} o con ${formatQuantity(minQuantityMilli)} o menos`,
      tone: 'warning',
    },
  ];
}

// Lo que lee el lector de pantalla junto al número del menú: "3 productos requieren atención".
export const attentionLabel = (n) => (n === 1 ? 'producto requiere atención' : 'productos requieren atención');
