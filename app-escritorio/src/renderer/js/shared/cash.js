// Caja y cierre del día: estados, avisos y cálculos, los mismos en la pantalla y en la capa de datos (RD-32).
import { formatMoney } from './format.js';
import { cleanText } from './items.js';
import { REASON_MAX } from './sales.js';

// Códigos del error cuando falta la caja: la pantalla ofrece abrirla, cerrar la de ayer o explica que hoy ya se cerró.
export const CASH_NOT_OPEN = 'cash_not_open';
export const CASH_STALE = 'cash_stale';
export const CASH_DAY_CLOSED = 'cash_day_closed';

export const CASH_STATES = { none: 'Sin abrir', open: 'Abierta', stale: 'Abierta desde otro día', closed: 'Cerrada' };

export const CASH_NOT_OPEN_MESSAGE = 'La caja de hoy no está abierta. Abrir la caja para registrar ventas, abonos y salidas.';
export const CASH_DAY_CLOSED_MESSAGE = 'La caja de hoy ya se cerró. Para registrar algo más, reabrir el cierre en Caja.';
export const staleCashMessage = (date) => `La caja del ${date} sigue abierta. Cerrarla en Caja antes de abrir la de hoy.`;

export const CASH_NOTE_MAX = REASON_MAX;

// Diferencia del cuadre en palabras: sobra si se contó más de lo esperado, falta si menos.
export function differenceText(cents) {
  if (cents > 0) return `Sobran ${formatMoney(cents)}`;
  if (cents < 0) return `Faltan ${formatMoney(-cents)}`;
  return 'Cuadra';
}

export function noteProblem(value) {
  const text = cleanText(value);
  if ([...text].length > CASH_NOTE_MAX) return `La nota admite hasta ${CASH_NOTE_MAX} caracteres.`;
  return '';
}

// Efectivo que tiene que haber en la gaveta según el resumen del día. Las anulaciones de otros días devuelven
// efectivo hoy, igual que las devoluciones.
export function expectedCash(summary) {
  return (
    summary.openingFundCents +
    summary.sales.byMethod.cash +
    summary.creditPayments.byMethod.cash -
    summary.returns.cashCents -
    summary.withdrawals.totalCents -
    summary.earlierVoids.byMethod.cash
  );
}
