// Ventas: cuentas, límites y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
// Dinero en centavos y cantidades en milésimas (RD-26). Las cuentas que multiplican van en BigInt.
import { MAX_MONEY_CENTS } from './money.js';
import { parseQuantity, QUANTITY_SCALE } from './quantity.js';
import { formatQuantityWithUnit } from './format.js';
import { withoutThousands } from './number-text.js';
import { cleanText } from './items.js';
import { normalizeText } from './text.js';

export const PAYMENT_METHODS = { cash: 'Efectivo', transfer: 'Transferencia', card: 'Tarjeta' };
export const METHOD_ORDER = ['cash', 'transfer', 'card'];
export const SALE_STATUS_LABELS = { active: 'Pagada', credit: 'A crédito', returned: 'Con devolución', voided: 'Anulada' };
// Estado que se muestra: una venta activa con una parte fiada dice A crédito, no Pagada. Lo guardado no cambia.
export const shownSaleStatus = (status, creditCents) => (status === 'active' && creditCents > 0 ? 'credit' : status);
export const DISCOUNT_KINDS = { percent: 'Porcentaje', amount: 'Monto en lempiras' };
// Líneas de una venta: la pantalla no crece sin límite.
export const SALE_LINES_MAX = 50;
export const REASON_MAX = 300;
// 100 % en centésimas de porcentaje: 12.5 % es 1250.
export const FULL_RATE = 10_000;

// Código del error cuando la venta cambió en otra sesión (anulada o devuelta): la pantalla la vuelve a cargar.
export const SALE_CHANGED = 'sale_changed';
export const SALE_REPEATED = 'Esta venta ya se registró con otros datos. Abrir Ventas registradas para revisarla.';
export const VOID_WITH_RETURNS =
  'Esta venta ya tiene una devolución y no se puede anular. Para deshacer el resto, registrar la devolución de lo que queda.';
export const ALREADY_VOIDED = 'Esta venta ya está anulada. Volver a abrirla para ver su estado.';
export const NOTHING_TO_RETURN = 'De esta venta ya no queda nada por devolver.';
export const SERVICE_WHOLE = 'La cantidad de un servicio tiene que ser entera.';
export const SALE_TOO_LARGE = 'El total de la venta pasa de L 999,999,999,999.99. Revisar las cantidades y los precios.';
export const RETURN_TOO_PRECISE = 'La cantidad quedaría con más de 3 decimales en la unidad del producto. Escribir otra.';
export const LINE_ROUNDS_TO_ZERO = 'La cantidad es tan pequeña que el importe queda en L 0.00. Escribir una cantidad mayor.';

const RATE_PATTERN = /^(\d*)(?:\.(\d*))?$/;

// Porcentaje escrito ("12.5", "10 %") en centésimas de porcentaje, de más de 0 a 100.
export function parseRate(input) {
  const raw = String(input ?? '')
    .trim()
    .replace(/\s*%$/, '');
  if (raw === '') return { ok: false, error: 'Ingresar el porcentaje del descuento.' };
  if (raw.startsWith('-')) return { ok: false, error: 'El porcentaje no puede ser negativo. Escribir un número mayor que 0 y hasta 100.' };
  const text = withoutThousands(raw);
  const match = text === null ? null : RATE_PATTERN.exec(text);
  if (!match || (match[1] === '' && !match[2]))
    return { ok: false, error: 'El porcentaje tiene que ser un número, por ejemplo 10 o 12.5.' };
  const [, whole, fraction = ''] = match;
  if (fraction.length > 2) return { ok: false, error: 'El porcentaje lleva como máximo 2 decimales, por ejemplo 12.75.' };
  if (whole.replace(/^0+/, '').length > 3) return { ok: false, error: 'El porcentaje tiene que ser 100 o menos.' };
  const value = Number(whole || 0) * 100 + Number(fraction.padEnd(2, '0'));
  if (value === 0) return { ok: false, error: 'El descuento tiene que ser mayor que 0.' };
  if (value > FULL_RATE) return { ok: false, error: 'El porcentaje tiene que ser 100 o menos.' };
  return { ok: true, value };
}

// "12.5 %", "10 %".
export function formatRate(rate) {
  const whole = Math.floor(rate / 100);
  const fraction = String(rate % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''} %`;
}

// Redondeo al entero más cercano, la mitad hacia arriba, de a / b con a y b positivos.
const roundDiv = (a, b) => (a * 2n + b) / (b * 2n);

// Importe de una línea antes de descuentos: precio por cantidad, redondeado al centavo. null si pasa del máximo.
export function lineGross(priceCents, qtyMilli) {
  const value = roundDiv(BigInt(priceCents) * BigInt(qtyMilli), BigInt(QUANTITY_SCALE));
  return value > BigInt(MAX_MONEY_CENTS) ? null : Number(value);
}

// Centavos que descuenta { kind, value } sobre base: el porcentaje se redondea al centavo y el monto va tal cual.
export function discountAmount(base, discount) {
  if (!discount) return 0;
  if (discount.kind === 'percent') return Number(roundDiv(BigInt(base) * BigInt(discount.value), BigInt(FULL_RATE)));
  return discount.value;
}

// Aviso si el descuento no cabe en base; vacío si está bien. El valor ya viene validado como entero positivo.
// of nombra la base en el aviso: "del importe" en una línea, "del total" en el descuento al total.
export function discountProblem(base, discount, of = 'del importe') {
  if (!discount) return '';
  if (discount.kind === 'percent') return discount.value > FULL_RATE ? 'El porcentaje tiene que ser 100 o menos.' : '';
  return discount.value > base ? `El descuento no puede pasar ${of}. Escribir un monto menor.` : '';
}

// Parte de cada línea en el descuento al total, proporcional a lo que queda de cada una. El residuo del redondeo va a
// las líneas con mayor fracción, para que las partes sumen exacto el descuento y una devolución completa devuelva lo cobrado.
export function discountShares(amounts, discount) {
  const base = amounts.reduce((a, b) => a + b, 0);
  if (!discount || !base) return amounts.map(() => 0);
  const big = BigInt(discount);
  const shares = amounts.map((a) => Number((big * BigInt(a)) / BigInt(base)));
  let left = discount - shares.reduce((a, b) => a + b, 0);
  const order = amounts
    .map((a, i) => [(big * BigInt(a)) % BigInt(base), i])
    .sort((x, y) => (x[0] === y[0] ? x[1] - y[1] : x[0] > y[0] ? -1 : 1));
  for (const [, i] of order) {
    if (left === 0) break;
    shares[i] += 1;
    left -= 1;
  }
  return shares;
}

// Cuentas de una venta. lines: [{ priceCents, qtyMilli, discount }]; totalDiscount: { kind, value } o null.
// Devuelve el detalle de cada línea y los totales, o { problem, index, field } con el primer dato que no cuadra (index
// null es el descuento al total; field, el campo de la línea).
export function computeSale(lines, totalDiscount) {
  const out = [];
  for (const [index, line] of lines.entries()) {
    const gross = lineGross(line.priceCents, line.qtyMilli);
    if (gross === null) return { problem: SALE_TOO_LARGE, index, field: 'quantityMilli' };
    if (gross === 0) return { problem: LINE_ROUNDS_TO_ZERO, index, field: 'quantityMilli' };
    const problem = discountProblem(gross, line.discount);
    if (problem) return { problem, index, field: 'discount' };
    out.push({ gross, discount: discountAmount(gross, line.discount) });
  }
  const afterLines = out.map((l) => l.gross - l.discount);
  const base = afterLines.reduce((a, b) => a + b, 0);
  if (base > MAX_MONEY_CENTS) return { problem: SALE_TOO_LARGE, index: null, field: null };
  const totalProblem = discountProblem(base, totalDiscount, 'del total');
  if (totalProblem) return { problem: totalProblem, index: null, field: null };
  const total = discountAmount(base, totalDiscount);
  const shares = discountShares(afterLines, total);
  return {
    lines: out.map((l, i) => ({ ...l, share: shares[i], net: afterLines[i] - shares[i] })),
    subtotal: out.reduce((sum, l) => sum + l.gross, 0),
    linesDiscount: out.reduce((sum, l) => sum + l.discount, 0),
    totalDiscount: total,
    total: base - total,
  };
}

// Lo que se devuelve por qty más de una línea que cobró net por qtySold, cuando ya se devolvió done.
// Diferencia de acumulados: varias devoluciones parciales suman lo mismo que una sola.
export function refundFor({ net, qtySold, done, qty }) {
  const part = (q) => Number(roundDiv(BigInt(net) * BigInt(q), BigInt(qtySold)));
  return part(done + qty) - part(done);
}

// Lo que se devuelve por qty más de una línea de getSale.
export const lineRefund = (line, qty) => refundFor({ net: line.netCents, qtySold: line.qtyMilli, done: line.returnedQtyMilli, qty });

// Cantidad a devolver de una línea de getSale, escrita en la pantalla: { qty } (0 si está vacía) o { error }, con los
// mismos límites que la capa de datos.
export function parseReturnQuantity(input, line) {
  const q = parseQuantity(input, { required: false, allowFraction: line.allowsFraction });
  if (!q.ok) return { error: q.error };
  if (q.value === null) return { qty: 0 };
  if (q.value > line.returnableQtyMilli)
    return { error: `Se pueden devolver hasta ${formatQuantityWithUnit(line.returnableQtyMilli, line.unitName)}.` };
  if (baseQuantity(q.value, line.factorMilli) === null) return { error: RETURN_TOO_PRECISE };
  return { qty: q.value };
}

// Cuántas milésimas de la unidad del producto son qtyMilli de una unidad con ese factor; null si quedan más de 3 decimales.
export function baseQuantity(qtyMilli, factorMilli) {
  const scaled = BigInt(qtyMilli) * BigInt(factorMilli);
  if (scaled % BigInt(QUANTITY_SCALE) !== 0n) return null;
  return scaled / BigInt(QUANTITY_SCALE);
}

// Letra de la sucursal para el número de venta: Principal P, Culuco C, El Carbón E.
export function branchPrefix(branchName) {
  const letter = normalizeText(branchName).replace(/[^a-z]/g, '')[0];
  return letter ? letter.toUpperCase() : 'V';
}

export const saleCode = (prefix, number) => `${prefix}-${String(number).padStart(6, '0')}`;

export function reasonProblem(value, what) {
  const text = cleanText(value);
  if (!text) return `Escribir el motivo de la ${what}.`;
  // Por caracteres, como length() de SQLite: un emoji cuenta uno.
  if ([...text].length > REASON_MAX) return `El motivo admite hasta ${REASON_MAX} caracteres.`;
  return '';
}
