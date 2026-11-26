// Ticket de venta (propuesta 2.2 y plan, Fase 8): texto de ancho fijo para la impresora térmica. Sin impuestos: el
// precio de cada línea ya es el total (decisión 7 del plan).
import { formatDateTime, formatMoney, formatQuantity, formatQuantityWithUnit, formatSignedMoney } from './format.js';
import { formatRate, PAYMENT_METHODS } from './sales.js';

export const TICKET_WIDTH_MIN = 58;
export const TICKET_WIDTH_MAX = 80;
export const TICKET_WIDTH_DEFAULT = 80;
export const PRINTER_NAME_MAX = 200;
export const BUSINESS_NAME = 'Veterinaria Castro';

// Caracteres por línea con la letra normal de una térmica: 32 en papel de 58 mm y 48 en el de 80.
export function ticketColumns(widthMm) {
  return 32 + Math.round(((widthMm - TICKET_WIDTH_MIN) * 16) / (TICKET_WIDTH_MAX - TICKET_WIDTH_MIN));
}

export const TICKET_WIDTH_PROBLEM = `El ancho del ticket tiene que ser un número entero de ${TICKET_WIDTH_MIN} a ${TICKET_WIDTH_MAX}.`;

export function ticketWidthProblem(value) {
  return Number.isInteger(value) && value >= TICKET_WIDTH_MIN && value <= TICKET_WIDTH_MAX ? '' : TICKET_WIDTH_PROBLEM;
}

// Espacio que no parte el renglón: un monto como "L 950.00" queda junto y se imprime con espacio normal.
const KEEP = '\u00a0';
const keepTogether = (text) => text.replace(/ /g, KEEP);

// Parte el texto en renglones de cols caracteres, por palabras; una palabra más larga que el renglón se corta.
export function wrapText(text, cols) {
  const lines = [];
  let current = '';
  for (const word of String(text)
    .trim()
    .split(/[^\S\u00a0]+/)
    .filter(Boolean)) {
    let rest = word;
    while (rest.length > cols) {
      if (current) lines.push(current);
      lines.push(rest.slice(0, cols));
      current = '';
      rest = rest.slice(cols);
    }
    if (!rest) continue;
    if (!current) current = rest;
    else if (current.length + 1 + rest.length <= cols) current = `${current} ${rest}`;
    else {
      lines.push(current);
      current = rest;
    }
  }
  if (current) lines.push(current);
  return lines.map((line) => line.replaceAll(KEEP, ' '));
}

export function centerText(text, cols) {
  return wrapText(text, cols).map((line) => `${' '.repeat(Math.floor((cols - line.length) / 2))}${line}`.trimEnd());
}

// Texto a la izquierda y monto a la derecha. Si no caben juntos, el texto se parte y el monto va en su último renglón,
// o en uno aparte si tampoco cabe ahí.
export function amountRow(label, amount, cols, indent = '') {
  const rows = wrapText(label, cols - indent.length).map((l) => `${indent}${l}`);
  const last = rows.pop() ?? '';
  if (last.length + 1 + amount.length <= cols) return [...rows, `${last}${' '.repeat(cols - last.length - amount.length)}${amount}`];
  return [...rows, last, amount.padStart(cols)];
}

function lineQuantity(line) {
  return line.kind === 'service' ? formatQuantity(line.qtyMilli) : formatQuantityWithUnit(line.qtyMilli, line.unitName);
}

function lineRows(line, cols) {
  const rows = wrapText(line.name, cols);
  rows.push(
    ...amountRow(`${lineQuantity(line)} ${keepTogether(`x ${formatMoney(line.priceCents)}`)}`, formatMoney(line.grossCents), cols, '  '),
  );
  if (line.discountCents) {
    const label = line.discountRate ? `Descuento ${keepTogether(formatRate(line.discountRate))}` : 'Descuento';
    rows.push(...amountRow(label, formatSignedMoney(-line.discountCents), cols, '  '));
  }
  return rows;
}

// El nombre de la sucursal puede empezar ya con "Sucursal": no se repite la palabra.
export function branchLine(branchName) {
  return /^sucursal\b/i.test(branchName) ? branchName : `Sucursal ${branchName}`;
}

export const VOID_TITLE = 'VENTA ANULADA';

// Lo que quedó a crédito. Al cobrar, es lo que queda debiendo; en una reimpresión no se sabe qué abonó el cliente
// después, así que se dice lo que fue a crédito y lo que bajaron las devoluciones.
function creditRows(sale, reprinted, row) {
  const { creditCents, returnedCreditCents = 0 } = sale.credit;
  if (sale.void) return row('Crédito anulado', creditCents);
  if (!reprinted) return row('Queda a crédito', creditCents);
  if (!returnedCreditCents) return row('Fue a crédito', creditCents);
  return [
    ...row('Fue a crédito', creditCents),
    ...row('Devuelto del crédito', -returnedCreditCents, true),
    ...row('Crédito neto', creditCents - returnedCreditCents),
  ];
}

// sale es lo que devuelve sales.get. reprintedAt: fecha de la reimpresión, o null en la primera impresión.
export function ticketLines(sale, { branchName, widthMm, reprintedAt = null, title = null }) {
  const cols = ticketColumns(widthMm);
  const rule = '-'.repeat(cols);
  const row = (label, cents, signed = false) => amountRow(label, signed ? formatSignedMoney(cents) : formatMoney(cents), cols);
  const out = [...centerText(BUSINESS_NAME, cols)];
  if (branchName) out.push(...centerText(branchLine(branchName), cols));
  if (sale.void) out.push('', ...centerText(VOID_TITLE, cols));
  if (title) out.push(...centerText(title, cols));
  out.push('', ...wrapText(`Venta ${sale.code}`, cols), ...wrapText(`Fecha: ${formatDateTime(sale.createdAt)}`, cols));
  out.push(...wrapText(`Atendió: ${sale.userName}`, cols));
  if (reprintedAt) out.push(...wrapText(`Reimpresión: ${formatDateTime(reprintedAt)}`, cols));
  if (sale.void) out.push(...wrapText(`Anulada: ${formatDateTime(sale.void.createdAt)}`, cols));
  out.push(rule);
  for (const line of sale.lines) out.push(...lineRows(line, cols));
  out.push(rule, ...row('Subtotal', sale.subtotalCents));
  if (sale.linesDiscountCents) out.push(...row('Descuentos de las líneas', -sale.linesDiscountCents, true));
  if (sale.totalDiscountCents) {
    const label = sale.totalDiscountRate ? `Descuento al total ${keepTogether(formatRate(sale.totalDiscountRate))}` : 'Descuento al total';
    out.push(...row(label, -sale.totalDiscountCents, true));
  }
  out.push(...row('Total', sale.totalCents));
  if (reprintedAt && sale.refundedCents) out.push(...row('Devuelto', -sale.refundedCents, true));
  if (sale.payments.length) out.push(rule);
  for (const p of sale.payments) out.push(...row(PAYMENT_METHODS[p.method], p.amountCents));
  if (sale.cashReceivedCents !== null) {
    out.push(...row('Efectivo recibido', sale.cashReceivedCents), ...row('Cambio', sale.changeCents));
  }
  if (sale.credit) {
    const paid = sale.payments.reduce((sum, p) => sum + p.amountCents, 0);
    out.push(rule, ...wrapText(`Cliente: ${sale.credit.customerName}`, cols));
    out.push(...row('Pagado', paid), ...creditRows(sale, reprintedAt !== null, row));
  }
  out.push(rule, ...centerText(sale.void ? 'Ticket sin valor, venta anulada.' : 'Gracias por la compra.', cols));
  return out;
}

// Venta de ejemplo para el ticket de prueba y la vista previa de la pantalla Impresora.
export function sampleSale({ userName, now }) {
  return {
    code: 'P-000000',
    createdAt: now.toISOString(),
    userName,
    subtotalCents: 155000,
    linesDiscountCents: 2500,
    totalDiscountRate: null,
    totalDiscountCents: 0,
    totalCents: 152500,
    cashReceivedCents: 160000,
    changeCents: 7500,
    refundedCents: 0,
    void: null,
    credit: null,
    lines: [
      {
        kind: 'product',
        name: 'Producto de ejemplo con un nombre largo',
        unitName: 'unidad',
        qtyMilli: 2000,
        priceCents: 12500,
        grossCents: 25000,
        discountRate: 1000,
        discountCents: 2500,
      },
      {
        kind: 'service',
        name: 'Servicio de ejemplo',
        unitName: null,
        qtyMilli: 1000,
        priceCents: 130000,
        grossCents: 130000,
        discountRate: null,
        discountCents: 0,
      },
    ],
    payments: [{ method: 'cash', amountCents: 152500 }],
  };
}

export const TEST_TICKET_TITLE = 'Ticket de prueba';
