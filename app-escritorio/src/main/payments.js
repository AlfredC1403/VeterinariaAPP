import { UserError } from './errors.js';
import { money } from './items.js';
import { formatMoney } from '../renderer/js/shared/format.js';
import { METHOD_ORDER, PAYMENT_METHODS } from '../renderer/js/shared/sales.js';

// Pago mixto de una venta o de un abono: un método por fila, con el efectivo recibido y el cambio.
// total null no compara la suma con un total: en un abono, lo pagado es el monto del abono. Con partial, lo pagado
// puede quedar por debajo del total (en una venta a crédito, el resto queda a cuenta del cliente).
export function checkPayments(payments, cashReceived, total, { partial = false } = {}) {
  if (!Array.isArray(payments)) throw new TypeError('payments tiene que ser una lista');
  const seen = new Set();
  const list = payments.map((p, index) => {
    const field = `payments.${index}.amountCents`;
    if (!Object.hasOwn(PAYMENT_METHODS, p?.method)) throw new TypeError('Método de pago desconocido');
    if (seen.has(p.method)) {
      throw new UserError(`${PAYMENT_METHODS[p.method]} está dos veces. Juntar los montos en una sola fila.`, { field });
    }
    seen.add(p.method);
    const amount = money(p.amountCents, field, { empty: 'Ingresar el monto.', zero: 'Ingresar el monto o quitar este método.' });
    return { method: p.method, amountCents: amount };
  });
  const paid = list.reduce((sum, p) => sum + p.amountCents, 0);
  if (total !== null && (paid > total || (paid < total && !partial))) {
    const gap = Math.abs(total - paid);
    throw new UserError(
      paid < total
        ? `Faltan ${formatMoney(gap)} para completar el total.`
        : `Los pagos pasan el total por ${formatMoney(gap)}. Revisar los montos.`,
      { field: 'payments' },
    );
  }
  const cash = list.find((p) => p.method === 'cash');
  let change = 0;
  if (cashReceived !== null && cashReceived !== undefined) {
    if (!cash) throw new UserError('El efectivo recibido solo va con un pago en efectivo.', { field: 'cashReceivedCents' });
    const received = money(cashReceived, 'cashReceivedCents', { empty: 'Ingresar el efectivo recibido.' });
    if (received < cash.amountCents) {
      throw new UserError('El efectivo recibido no alcanza para el monto en efectivo. Revisar lo recibido.', {
        field: 'cashReceivedCents',
      });
    }
    change = received - cash.amountCents;
  }
  return { list: METHOD_ORDER.map((m) => list.find((p) => p.method === m)).filter(Boolean), paid, received: cashReceived ?? null, change };
}
