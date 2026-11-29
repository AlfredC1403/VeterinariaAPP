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

// Un dato del encabezado, como Atendió o Cliente: la etiqueta a la izquierda y el valor a la derecha. Si no caben
// juntos, el valor va debajo, partido por palabras y alineado a la derecha.
export function factRows(label, value, cols) {
  if (label.length + 1 + value.length <= cols) return [`${label}${' '.repeat(cols - label.length - value.length)}${value}`];
  return [label, ...wrapText(value, cols).map((line) => line.padStart(cols))];
}

function lineQuantity(line) {
  return line.kind === 'service' ? formatQuantity(line.qtyMilli) : formatQuantityWithUnit(line.qtyMilli, line.unitName);
}

const netCents = (line) => line.grossCents - (line.discountCents ?? 0);

// Columnas de la tabla de productos: cantidad, descripción e importe. La cantidad y el importe miden lo que el más
// largo de la venta, para que todos queden alineados.
const QTY_HEADER = 'CANT.';
const AMOUNT_HEADER = 'IMPORTE';

function tableColumns(lines, cols) {
  const qty = Math.max(QTY_HEADER.length, ...lines.map((l) => formatQuantity(l.qtyMilli).length)) + 1;
  const amount = Math.max(AMOUNT_HEADER.length, ...lines.map((l) => formatMoney(netCents(l)).length));
  return { qty, amount, description: cols - qty - amount - 1 };
}

// Renglones del nombre de un producto. Si todas sus palabras caben en la columna DESCRIPCIÓN, va en ella; si alguna no
// cabe (una palabra larga en 58 mm, o un importe enorme que angosta la columna), el primer renglón lleva solo la
// cantidad y el importe, y el nombre va debajo con el ancho de la descripción más el del importe.
function nameRows(name, widths, cols) {
  const words = String(name)
    .trim()
    .split(/[^\S\u00a0]+/);
  if (widths.description > 0 && words.every((word) => word.length <= widths.description)) return wrapText(name, widths.description);
  return ['', ...wrapText(name, cols - widths.qty)];
}

// Una fila de la tabla: la cantidad y el importe en el primer renglón, el nombre en negrita y debajo los detalles.
function tableRows(first, details, cols, widths) {
  const indent = ' '.repeat(widths.qty);
  const [head, ...rest] = nameRows(first.text, widths, cols);
  const left = `${first.qty.padEnd(widths.qty)}${head}`.trimEnd();
  const gap = cols - left.length - first.amount.length;
  // Si la cantidad y el importe no caben juntos en el papel, el importe va en un renglón aparte.
  const rows =
    gap >= 1
      ? [{ text: `${left}${' '.repeat(gap)}${first.amount}`, style: 'bold' }]
      : [
          { text: left, style: 'bold' },
          { text: first.amount.padStart(cols), style: 'bold' },
        ];
  for (const text of rest) rows.push({ text: `${indent}${text}`, style: 'bold' });
  for (const detail of details) {
    for (const text of wrapText(detail, cols - widths.qty)) rows.push({ text: `${indent}${text}`, style: 'normal' });
  }
  return rows;
}

function productRows(lines, cols) {
  const widths = tableColumns(lines, cols);
  const header = `${QTY_HEADER.padEnd(widths.qty)}DESCRIPCIÓN`;
  const out = [
    { text: `${header}${' '.repeat(Math.max(1, cols - header.length - AMOUNT_HEADER.length))}${AMOUNT_HEADER}`, style: 'bold' },
    { text: '-'.repeat(cols), style: 'rule' },
  ];
  lines.forEach((line, i) => {
    if (i > 0) out.push({ text: '-'.repeat(cols), style: 'dashed' });
    const details = [`${lineQuantity(line)} ${keepTogether(`x ${formatMoney(line.priceCents)}`)}`];
    if (line.discountCents) {
      const label = line.discountRate ? `Descuento ${keepTogether(formatRate(line.discountRate))}` : 'Descuento';
      details.push(`${label} ${keepTogether(formatSignedMoney(-line.discountCents))}`);
    }
    const first = { qty: formatQuantity(line.qtyMilli), text: line.name, amount: formatMoney(netCents(line)) };
    out.push(...tableRows(first, details, cols, widths));
  });
  return out;
}

// El nombre de la sucursal puede empezar ya con "Sucursal": no se repite la palabra.
export function branchLine(branchName) {
  return /^sucursal\b/i.test(branchName) ? branchName : `Sucursal ${branchName}`;
}

export const VOID_TITLE = 'VENTA ANULADA';

export const THANKS = 'Gracias por la compra.';
export const TICKET_MESSAGE = 'Animales sanos, familias tranquilas.';
export const VOID_FOOTER = 'Ticket sin valor, venta anulada.';

// Lo que quedó a crédito. Al cobrar, es lo que queda debiendo; en una reimpresión no se sabe qué abonó el cliente
// después, así que se dice lo que fue a crédito y lo que bajaron las devoluciones. La última fila es la que importa y va
// resaltada.
function creditRows(sale, reprinted, row) {
  const { creditCents, returnedCreditCents = 0 } = sale.credit;
  if (sale.void) return row('Crédito anulado', creditCents, { style: 'bold' });
  if (!reprinted) return row('Queda a crédito', creditCents, { style: 'bold' });
  if (!returnedCreditCents) return row('Fue a crédito', creditCents, { style: 'bold' });
  return [
    ...row('Fue a crédito', creditCents),
    ...row('Devuelto del crédito', -returnedCreditCents, { signed: true }),
    ...row('Crédito neto', creditCents - returnedCreditCents, { style: 'bold' }),
  ];
}

// Estilos de renglón que se dibujan como una línea y no como texto.
export const RULE_STYLES = new Set(['rule', 'dashed', 'thick']);
// El total va a doble tamaño: cada letra mide el doble de ancho y de alto, así que ocupa dos renglones.
export const BIG_SCALE = 2;
export const rowHeightInLines = (row) => (row.style === 'big' ? BIG_SCALE : 1);
// Lo que se dibuja de un renglón. El total a doble tamaño se centra con su propio ancho, no con los espacios que lo
// centran en letra normal.
export const rowDisplayText = (row) => (row.style === 'big' ? row.text.trim() : row.text);

// El ticket como renglones con su estilo, ya partidos al ancho del papel. style es normal, bold, title (nombre del
// negocio), section (título de una sección), big (el total, a doble tamaño), rule (línea), dashed (línea punteada entre
// productos) o thick (línea gruesa alrededor del total). text es el renglón en letra de ancho fijo; en las líneas son
// guiones, para que el texto solo se lea igual.
// sale es lo que devuelve sales.get. reprintedAt: fecha de la reimpresión, o null en la primera impresión.
export function ticketRows(sale, { branchName, widthMm, reprintedAt = null, title = null }) {
  const cols = ticketColumns(widthMm);
  const out = [];
  const add = (style, ...texts) => out.push(...texts.map((text) => ({ text, style })));
  const blank = () => add('normal', '');
  const line = (style) => add(style, '-'.repeat(cols));
  const row = (label, cents, { signed = false, style = 'normal' } = {}) =>
    amountRow(label, signed ? formatSignedMoney(cents) : formatMoney(cents), cols).map((text) => ({ text, style }));
  const section = (name) => {
    blank();
    add('section', name);
    line('rule');
  };

  add('title', ...centerText(BUSINESS_NAME.toUpperCase(), cols));
  if (branchName) add('normal', ...centerText(branchLine(branchName), cols));
  if (sale.void) add('bold', '', ...centerText(VOID_TITLE, cols));
  if (title) add('bold', ...centerText(title, cols));
  blank();
  const fact = (label, value) => add('normal', ...factRows(label, value, cols));
  fact('Venta', sale.code);
  fact('Fecha', formatDateTime(sale.createdAt));
  fact('Atendió', sale.userName);
  if (sale.credit) fact('Cliente', sale.credit.customerName);
  if (reprintedAt) fact('Reimpresión', formatDateTime(reprintedAt));
  if (sale.void) fact('Anulada', formatDateTime(sale.void.createdAt));

  section('PRODUCTOS');
  out.push(...productRows(sale.lines, cols));
  // Cada importe ya trae su descuento. Con descuento al total se muestra de qué suma sale el total.
  if (sale.totalDiscountCents) {
    line('rule');
    out.push(...row('Suma de productos', sale.subtotalCents - sale.linesDiscountCents));
    const label = sale.totalDiscountRate ? `Descuento ${keepTogether(formatRate(sale.totalDiscountRate))} al total` : 'Descuento al total';
    out.push(...row(label, -sale.totalDiscountCents, { signed: true }));
  }
  line('thick');
  add('bold', ...centerText('TOTAL A PAGAR', cols));
  // A doble tamaño caben menos letras: si el total no cabe así, va en letra normal resaltada.
  const total = formatMoney(sale.totalCents);
  if (total.length <= Math.floor(cols / BIG_SCALE)) add('big', ...centerText(total, cols));
  else add('bold', ...centerText(total, cols));
  line('thick');
  if (reprintedAt && sale.refundedCents) out.push(...row('Devuelto', -sale.refundedCents, { signed: true }));

  // El efectivo recibido y el cambio no van en el ticket: son para quien cobra y se ven en la pantalla.
  if (sale.payments.length) {
    section(sale.credit ? 'ABONO' : 'FORMA DE PAGO');
    for (const p of sale.payments) out.push(...row(PAYMENT_METHODS[p.method], p.amountCents));
  }
  if (sale.credit) {
    section('CRÉDITO');
    const paid = sale.payments.reduce((sum, p) => sum + p.amountCents, 0);
    out.push(...row(reprintedAt ? 'Pagado al vender' : 'Pagado hoy', paid), ...creditRows(sale, reprintedAt !== null, row));
  }
  blank();
  if (sale.void) add('bold', ...centerText(VOID_FOOTER, cols));
  else {
    add('bold', ...centerText(THANKS, cols));
    add('normal', ...centerText(TICKET_MESSAGE, cols));
  }
  return out;
}

// El ticket en texto solo, renglón por renglón: lo que guarda la impresora de prueba y las referencias aprobadas.
export function plainLines(rows) {
  return rows.map((row) => row.text);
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
