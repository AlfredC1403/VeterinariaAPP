import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  amountRow,
  BIG_SCALE,
  branchLine,
  centerText,
  factRows,
  plainLines,
  sampleSale,
  ticketColumns,
  THANKS,
  TICKET_MESSAGE,
  ticketRows,
  ticketWidthProblem,
  TICKET_WIDTH_PROBLEM,
  VOID_FOOTER,
  VOID_TITLE,
  wrapText,
} from '../../src/renderer/js/shared/ticket.js';
import { ticketHtml, ticketPageSize } from '../../src/main/ticket-page.js';
import { createFolderPrinter, DISCONNECTED_FILE, OFF_PRINTER, TEST_PRINTER, testPrintersDir } from '../../src/main/folder-printer.js';

// El ticket en texto solo, como lo guarda la impresora de prueba.
const ticketLines = (sale, options) => plainLines(ticketRows(sale, options));

test('en papel de 58 mm entran 32 letras por renglón y en el de 80, 48', () => {
  assert.deepEqual(
    [58, 60, 69, 70, 80].map((w) => ticketColumns(w)),
    [32, 33, 40, 41, 48],
  );
});

test('el ancho del papel es un entero de 58 a 80', () => {
  for (const width of [58, 70, 80]) assert.equal(ticketWidthProblem(width), '', String(width));
  for (const width of [57, 81, 70.5, '80', null, Number.NaN]) assert.equal(ticketWidthProblem(width), TICKET_WIDTH_PROBLEM, String(width));
});

test('el texto se parte por palabras y una palabra más larga que el renglón se corta', () => {
  assert.deepEqual(wrapText('Concentrado para cerdo de engorde', 12), ['Concentrado', 'para cerdo', 'de engorde']);
  assert.deepEqual(wrapText('  Antiparasitario   ', 6), ['Antipa', 'rasita', 'rio']);
  assert.deepEqual(wrapText('Ab Antiparasitario', 6), ['Ab', 'Antipa', 'rasita', 'rio']);
  assert.deepEqual(wrapText('Antiparasi x', 5), ['Antip', 'arasi', 'x']);
  assert.deepEqual(wrapText('', 10), []);
  assert.deepEqual(centerText('Hola', 10), ['   Hola']);
});

test('el monto va a la derecha y, si no cabe junto al texto, va en el último renglón del texto o en uno aparte', () => {
  assert.deepEqual(amountRow('Total', 'L 10.00', 20), ['Total        L 10.00']);
  assert.deepEqual(amountRow('Descuentos de las líneas', '-L 52.50', 20, '  '), ['  Descuentos de las', '  líneas    -L 52.50']);
  assert.deepEqual(amountRow('Crédito tras devoluciones', 'L 15.00', 20), ['Crédito tras', 'devoluciones L 15.00']);
  assert.deepEqual(amountRow('Efectivo recibido', 'L 1,000.00', 20), ['Efectivo recibido', '          L 1,000.00']);
  assert.equal(amountRow('Total', 'L 10.00', 13)[0].length, 13);
});

test('un dato del encabezado que no cabe junto a su etiqueta va debajo, partido y a la derecha', () => {
  assert.deepEqual(factRows('Venta', 'P-000001', 20), ['Venta       P-000001']);
  assert.deepEqual(factRows('Cliente', 'Juan Pérez Rodríguez', 20), ['Cliente', 'Juan Pérez Rodríguez']);
  assert.deepEqual(factRows('Atendió', 'Ana María de los Ángeles', 20), ['Atendió', '    Ana María de los', '             Ángeles']);
});

test('el nombre largo del cliente y de quien atendió no se sale del papel de 58 mm', () => {
  const customerName = 'Juan Pérez Rodríguez de la Santísima Trinidad Hernández';
  const userName = 'María de los Ángeles Castro Hernández de la Cruz';
  const sale = { ...sampleSale({ userName, now: new Date('2026-11-26T20:40:00Z') }), credit: { customerName, creditCents: 152500 } };
  const lines = ticketLines(sale, { branchName: null, widthMm: 58 });
  assert.ok(lines.every((l) => l.length <= 32));
  const at = lines.indexOf('Cliente');
  assert.deepEqual(lines.slice(at, at + 3), ['Cliente', '      Juan Pérez Rodríguez de la', '    Santísima Trinidad Hernández']);
  assert.ok(lines.includes('Atendió'));
  assert.match(lines.join(' '), /María de los Ángeles Castro +Hernández de la Cruz/);
});

test('si una palabra del nombre no cabe en la columna, el nombre va completo debajo de la cantidad y el importe', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  sale.lines = [{ ...sale.lines[1], name: 'Antiinflamatorio inyectable' }];
  const rows = ticketRows(sale, { branchName: null, widthMm: 58 });
  const at = rows.findIndex((r) => r.text.startsWith('1 '));
  assert.deepEqual(
    rows.slice(at, at + 3).map((r) => [r.text, r.style]),
    [
      [`1${' '.repeat(21)}L 1,300.00`, 'bold'],
      ['      Antiinflamatorio', 'bold'],
      ['      inyectable', 'bold'],
    ],
  );
  assert.ok(!plainLines(rows).some((l) => /Antiinflamator$/.test(l)));
});

test('un importe enorme no corta el nombre de los demás productos ni se sale del papel', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  sale.lines = [
    { ...sale.lines[1], name: 'Consulta', grossCents: 30000 },
    { ...sale.lines[1], name: 'Cirugía mayor', qtyMilli: 1234567, grossCents: 123456789000 },
  ];
  const lines = ticketLines(sale, { branchName: null, widthMm: 58 });
  assert.ok(lines.every((l) => l.length <= 32));
  assert.ok(lines.includes('          Consulta'));
  assert.ok(lines.includes('          Cirugía mayor'));
  assert.ok(lines.some((l) => l.endsWith('L 1,234,567,890.00')));
});

test('un monto dentro del texto de la línea no se parte en dos renglones', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  sale.lines = [
    { ...sale.lines[0], name: 'Concentrado', unitName: 'Saco de 100 libras', qtyMilli: 1000, priceCents: 95000, grossCents: 95000 },
  ];
  const lines = ticketLines(sale, { branchName: null, widthMm: 58 });
  assert.ok(lines.includes('      1 Saco de 100 libras'));
  assert.ok(lines.includes('      x L 950.00'));
  assert.ok(lines.includes('      Descuento 10 % -L 25.00'));
  assert.ok(lines.every((l) => !l.includes(' ') && l.length <= 32));
  // Un importe enorme achica la descripción, pero el renglón no se pasa del ancho.
  sale.lines[0] = { ...sale.lines[0], unitName: 'Saco', priceCents: 123456789, grossCents: 123456789 };
  assert.ok(ticketLines(sale, { branchName: null, widthMm: 58 }).every((l) => l.length <= 32));
});

test('los productos van en tabla: cantidad, descripción en negrita e importe con su descuento ya restado', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  const rows = ticketRows(sale, { branchName: null, widthMm: 80 });
  const at = rows.findIndex((r) => r.text.startsWith('CANT.'));
  assert.deepEqual(rows[at - 2], { text: 'PRODUCTOS', style: 'section' });
  assert.equal(rows[at].text, `CANT. DESCRIPCIÓN${' '.repeat(24)}IMPORTE`);
  assert.equal(rows[at + 1].style, 'rule');
  assert.deepEqual(rows[at + 2], { text: `2     Producto de ejemplo con un${' '.repeat(8)}L 225.00`, style: 'bold' });
  assert.deepEqual(rows[at + 3], { text: '      nombre largo', style: 'bold' });
  assert.deepEqual(rows[at + 4], { text: '      2 unidades x L 125.00', style: 'normal' });
  assert.deepEqual(rows[at + 5], { text: '      Descuento 10 % -L 25.00', style: 'normal' });
  // Entre un producto y el siguiente va una línea punteada.
  assert.equal(rows[at + 6].style, 'dashed');
  assert.match(rows[at + 7].text, /^1 {5}Servicio de ejemplo +L 1,300\.00$/);
  // Una cantidad larga ensancha la columna para todos.
  sale.lines[1] = { ...sale.lines[1], qtyMilli: 1234500 };
  const wide = ticketLines(sale, { branchName: null, widthMm: 80 });
  assert.ok(wide.includes(`CANT.   DESCRIPCIÓN${' '.repeat(22)}IMPORTE`));
  assert.ok(wide.some((l) => l.startsWith('1,234.5 Servicio de ejemplo')));
});

test('el total a pagar va centrado y a doble tamaño entre dos líneas gruesas, y se achica si no cabe', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  const rows = ticketRows(sale, { branchName: null, widthMm: 58 });
  const at = rows.findIndex((r) => r.text.trim() === 'TOTAL A PAGAR');
  assert.deepEqual(
    rows.slice(at - 1, at + 3).map((r) => r.style),
    ['thick', 'bold', 'big', 'thick'],
  );
  assert.equal(rows[at + 1].text, '           L 1,525.00');
  // A doble tamaño en 58 mm caben 16 letras: un total más largo va en letra normal resaltada.
  const big = { ...sale, totalCents: 123456789000 };
  const total = ticketRows(big, { branchName: null, widthMm: 58 }).find((r) => r.text.includes('1,234,567,890.00'));
  assert.equal(total.style, 'bold');
});

test('el ticket no lleva el efectivo recibido ni el cambio, solo las formas de pago', () => {
  const sale = {
    ...sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') }),
    payments: [
      { method: 'cash', amountCents: 100000 },
      { method: 'card', amountCents: 52500 },
    ],
  };
  const rows = ticketRows(sale, { branchName: null, widthMm: 80 });
  const text = rows.map((r) => r.text).join('\n');
  assert.doesNotMatch(text, /recibido|Cambio/i);
  assert.match(text, /FORMA DE PAGO\n-+\nEfectivo +L 1,000\.00\nTarjeta +L 525\.00\n/);
  assert.equal(rows.find((r) => r.text === 'FORMA DE PAGO').style, 'section');
});

test('al final va el agradecimiento y el mensaje de la veterinaria', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  const rows = ticketRows(sale, { branchName: null, widthMm: 80 });
  assert.deepEqual(rows.slice(-2), [
    { text: `${' '.repeat(13)}${THANKS}`, style: 'bold' },
    { text: `${' '.repeat(6)}${TICKET_MESSAGE}`, style: 'normal' },
  ]);
  assert.equal(TICKET_MESSAGE, 'Animales sanos, familias tranquilas.');
});

const creditSale = (extra = {}) => ({
  ...sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') }),
  cashReceivedCents: null,
  changeCents: null,
  payments: [],
  credit: { customerName: 'Juan', creditCents: 152500, returnedCreditCents: 0 },
  ...extra,
});

test('una venta a crédito lleva el cliente arriba y lo que queda a crédito resaltado; sin pago no hay sección de abono', () => {
  const rows = ticketRows(creditSale(), { branchName: null, widthMm: 80 });
  const text = rows.map((r) => r.text).join('\n');
  assert.match(text, /\nCliente +Juan\n/);
  assert.doesNotMatch(text, /ABONO/);
  assert.match(text, /CRÉDITO\n-+\nPagado hoy +L 0\.00\nQueda a crédito +L 1,525\.00\n/);
  assert.equal(rows.find((r) => r.text.startsWith('Queda a crédito')).style, 'bold');
  const paid = ticketLines(creditSale({ payments: [{ method: 'cash', amountCents: 10000 }] }), { branchName: null, widthMm: 80 });
  assert.match(paid.join('\n'), /ABONO\n-+\nEfectivo +L 100\.00\n/);
});

test('la reimpresión de una venta anulada lo dice arriba y no muestra deuda a crédito', () => {
  const sale = creditSale({ void: { createdAt: '2026-11-26T21:00:00Z', reason: 'x', userName: 'Ana' } });
  const rows = ticketRows(sale, { branchName: 'Centro', widthMm: 58, reprintedAt: new Date('2026-11-27T15:00:00Z') });
  assert.deepEqual(rows[3], { text: `         ${VOID_TITLE}`, style: 'bold' });
  const lines = rows.map((r) => r.text);
  assert.ok(lines.includes(`Anulada${' '.repeat(9)}2026-11-26 15:00`));
  const text = lines.join('\n');
  assert.doesNotMatch(text, /Queda a crédito|Gracias|Animales/);
  assert.match(text, /Pagado al vender +L 0\.00\nCrédito anulado +L 1,525\.00/);
  assert.equal(lines.at(-1), VOID_FOOTER);
});

test('la reimpresión de un crédito resta lo devuelto y no dice que la deuda sigue vigente', () => {
  const reprintedAt = new Date('2026-11-27T15:00:00Z');
  const plain = ticketLines(creditSale(), { branchName: null, widthMm: 80, reprintedAt }).join('\n');
  assert.doesNotMatch(plain, /Queda a crédito|Crédito neto/);
  assert.match(plain, /Fue a crédito +L 1,525\.00/);
  const sale = creditSale({ refundedCents: 25000, credit: { customerName: 'Juan', creditCents: 152500, returnedCreditCents: 25000 } });
  const lines = ticketLines(sale, { branchName: null, widthMm: 58, reprintedAt });
  const text = lines.join('\n');
  assert.doesNotMatch(text, /Queda a crédito/);
  assert.match(text, /Fue a crédito +L 1,525\.00\nDevuelto del crédito +-L 250\.00\nCrédito neto +L 1,275\.00/);
  assert.ok(lines.every((l) => l.length <= 32));
});

test('el ticket no muestra impuestos y cada renglón cabe en el papel', () => {
  const sale = sampleSale({ userName: 'Ana López', now: new Date('2026-11-26T20:40:00Z') });
  for (const width of [58, 70, 80]) {
    const lines = ticketLines(sale, { branchName: 'Culuco', widthMm: width });
    assert.ok(
      lines.every((l) => l.length <= ticketColumns(width)),
      String(width),
    );
    const text = lines.join('\n');
    assert.doesNotMatch(text, /ISV|impuesto/i);
    assert.match(text, /VETERINARIA CASTRO\n +Sucursal Culuco\n/);
    assert.match(text, /\nFecha +2026-11-26 14:40\n/);
    assert.match(text, /\nAtendió +Ana López\n/);
  }
  // Sin nombre de sucursal no queda un renglón vacío de más arriba.
  assert.equal(ticketLines(sale, { branchName: null, widthMm: 80 })[1], '');
});

test('un descuento por monto en una línea o al total no muestra porcentaje', () => {
  const sale = {
    ...sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') }),
    totalDiscountCents: 1000,
    totalDiscountRate: null,
  };
  sale.lines = [{ ...sale.lines[0], discountRate: null }];
  const text = ticketLines(sale, { branchName: 'Principal', widthMm: 80 }).join('\n');
  assert.match(text, /\n {6}Descuento -L 25\.00\n/);
  assert.match(text, /\nDescuento al total {2,}-L 10\.00\n/);
});

test('con descuento al total se muestra la suma de los productos; sin él, no', () => {
  const now = new Date('2026-11-26T20:40:00Z');
  const sale = { ...sampleSale({ userName: 'Ana', now }), totalDiscountCents: 7625, totalDiscountRate: 500 };
  const text = ticketLines(sale, { branchName: null, widthMm: 80 }).join('\n');
  assert.match(text, /\nSuma de productos +L 1,525\.00\nDescuento 5 % al total +-L 76\.25\n/);
  assert.doesNotMatch(ticketLines(sampleSale({ userName: 'Ana', now }), { branchName: null, widthMm: 80 }).join('\n'), /Suma de productos/);
});

test('la página del ticket mide el ancho del papel y el alto de sus renglones, y escapa el texto', () => {
  const rows = (n, style = 'normal') => Array.from({ length: n }, () => ({ text: 'x', style }));
  assert.deepEqual(ticketPageSize(rows(10), 80), { width: 80000, height: 49000 });
  assert.deepEqual(ticketPageSize([], 58), { width: 58000, height: 15000 });
  // El total a doble tamaño cuenta como dos renglones.
  assert.deepEqual(ticketPageSize([...rows(8), ...rows(1, 'big')], 80), { width: 80000, height: 49000 });
  const html = ticketHtml([{ text: '<b>Perro & gato</b>', style: 'normal' }], 80);
  assert.match(html, /&lt;b&gt;Perro &amp; gato&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /size: 80mm 18.4mm/);
  assert.match(html, /font-size: 2.500mm/);
  assert.match(ticketHtml([], 58), /font-size: 2.604mm/);
});

test('la página dibuja las líneas, la negrita y el total centrado sin los espacios del renglón', () => {
  const html = ticketHtml(
    [
      { text: '----', style: 'thick' },
      { text: '   L 10.00', style: 'big' },
      { text: 'Total', style: 'bold' },
      { text: '', style: 'normal' },
    ],
    80,
  );
  assert.match(html, /<div class="r thick"><\/div>/);
  assert.match(html, /<div class="r big">L 10\.00<\/div>/);
  assert.match(html, /<div class="r bold">Total<\/div>/);
  assert.match(html, /<div class="r normal"> <\/div>/);
  // El total mide BIG_SCALE veces la letra normal, de alto y de ancho.
  assert.match(html, new RegExp(`\\.big \\{ height: ${BIG_SCALE * 3.4}mm; line-height: ${BIG_SCALE * 3.4}mm; font-size: ${BIG_SCALE}em;`));
});

test('si el nombre de la sucursal ya empieza con Sucursal, no se repite la palabra', () => {
  assert.equal(branchLine('Centro'), 'Sucursal Centro');
  assert.equal(branchLine('Sucursal Centro'), 'Sucursal Centro');
  assert.equal(branchLine('sucursal norte'), 'sucursal norte');
  assert.equal(branchLine('Sucursales unidas'), 'Sucursal Sucursales unidas');
});

test('la impresora de prueba deja cada ticket en la carpeta, falla apagada y al desconectarla', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-impresora-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(testPrintersDir({}), null);
  assert.equal(testPrintersDir({ VETCASTRO_TEST_PRINTERS: '  ' }), null);
  assert.equal(testPrintersDir({ VETCASTRO_TEST_PRINTERS: dir }), path.resolve(dir));
  const printer = createFolderPrinter(path.join(dir, 'tickets'));
  assert.deepEqual(
    (await printer.list()).map((p) => p.name),
    [TEST_PRINTER, OFF_PRINTER],
  );
  await printer.print({
    printerName: TEST_PRINTER,
    widthMm: 58,
    rows: [
      { text: 'Uno', style: 'bold' },
      { text: 'Dos', style: 'normal' },
    ],
  });
  await printer.print({ printerName: TEST_PRINTER, widthMm: 80, rows: [{ text: 'Tres', style: 'normal' }] });
  assert.equal(fs.readFileSync(path.join(dir, 'tickets', 'ticket-001.txt'), 'utf8'), `${TEST_PRINTER}\n58 mm\nUno\nDos\n`);
  assert.ok(fs.existsSync(path.join(dir, 'tickets', 'ticket-002.txt')));
  await assert.rejects(printer.print({ printerName: OFF_PRINTER, widthMm: 80, rows: [] }), /apagada/);
  fs.writeFileSync(path.join(dir, 'tickets', DISCONNECTED_FILE), '');
  await assert.rejects(printer.print({ printerName: TEST_PRINTER, widthMm: 80, rows: [] }), /desconectó/);
});
