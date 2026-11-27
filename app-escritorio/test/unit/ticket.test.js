import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  amountRow,
  branchLine,
  centerText,
  sampleSale,
  ticketColumns,
  ticketLines,
  ticketWidthProblem,
  TICKET_WIDTH_PROBLEM,
  VOID_TITLE,
  wrapText,
} from '../../src/renderer/js/shared/ticket.js';
import { ticketHtml, ticketPageSize } from '../../src/main/ticket-page.js';
import { createFolderPrinter, DISCONNECTED_FILE, OFF_PRINTER, TEST_PRINTER, testPrintersDir } from '../../src/main/folder-printer.js';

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

test('un monto dentro del texto de la línea no se parte en dos renglones', () => {
  const sale = sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') });
  sale.lines = [
    { ...sale.lines[0], name: 'Concentrado', unitName: 'Saco de 100 libras', qtyMilli: 1000, priceCents: 95000, grossCents: 95000 },
  ];
  const lines = ticketLines(sale, { branchName: null, widthMm: 58 });
  assert.ok(lines.includes('  1 Saco de 100 libras'));
  assert.ok(lines.includes('  x L 950.00            L 950.00'));
  assert.ok(lines.every((l) => !l.includes('\u00a0') && l.length <= 32));
  // Un precio que no cabe ni solo en el renglón deja el monto aparte, sin pasarse del ancho.
  sale.lines[0] = { ...sale.lines[0], unitName: 'Saco', priceCents: 123456789, grossCents: 123456789 };
  assert.ok(ticketLines(sale, { branchName: null, widthMm: 58 }).every((l) => l.length <= 32));
});

test('si el nombre de la sucursal ya empieza con Sucursal, no se repite la palabra', () => {
  assert.equal(branchLine('Centro'), 'Sucursal Centro');
  assert.equal(branchLine('Sucursal Centro'), 'Sucursal Centro');
  assert.equal(branchLine('sucursal norte'), 'sucursal norte');
  assert.equal(branchLine('Sucursales unidas'), 'Sucursal Sucursales unidas');
});

const creditSale = (extra = {}) => ({
  ...sampleSale({ userName: 'Ana', now: new Date('2026-11-26T20:40:00Z') }),
  cashReceivedCents: null,
  changeCents: null,
  payments: [],
  credit: { customerName: 'Juan', creditCents: 152500, returnedCreditCents: 0 },
  ...extra,
});

test('una venta a crédito sin pago lleva un solo separador antes del cliente', () => {
  const lines = ticketLines(creditSale(), { branchName: null, widthMm: 80 });
  const at = lines.findIndex((l) => l.startsWith('Cliente:'));
  assert.match(lines[at - 1], /^-+$/);
  assert.doesNotMatch(lines[at - 2], /^-+$/);
  assert.ok(lines.includes(`Queda a crédito${' '.repeat(23)}L 1,525.00`));
});

test('la reimpresión de una venta anulada lo dice arriba y no muestra deuda a crédito', () => {
  const sale = creditSale({ void: { createdAt: '2026-11-26T21:00:00Z', reason: 'x', userName: 'Ana' } });
  const lines = ticketLines(sale, { branchName: 'Centro', widthMm: 58, reprintedAt: new Date('2026-11-27T15:00:00Z') });
  assert.equal(lines[3], `         ${VOID_TITLE}`);
  assert.ok(lines.includes('Anulada: 2026-11-26 15:00'));
  const text = lines.join('\n');
  assert.doesNotMatch(text, /Queda a crédito|Gracias/);
  assert.match(text, /Crédito anulado +L 1,525\.00/);
  assert.equal(lines.at(-1), 'Ticket sin valor, venta anulada.');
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
    assert.match(text, /Sucursal Culuco/);
    assert.match(text, /Fecha: 2026-11-26 14:40/);
    assert.match(text, /Atendió: Ana López/);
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
  assert.match(text, /\n {2}Descuento {2,}-L 25\.00\n/);
  assert.match(text, /\nDescuento al total {2,}-L 10\.00\n/);
});

test('la página del ticket mide el ancho del papel y el alto de sus renglones, y escapa el texto', () => {
  assert.deepEqual(ticketPageSize(10, 80), { width: 80000, height: 49000 });
  assert.deepEqual(ticketPageSize(0, 58), { width: 58000, height: 15000 });
  const html = ticketHtml(['<b>Perro & gato</b>'], 80);
  assert.match(html, /&lt;b&gt;Perro &amp; gato&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /size: 80mm 18.4mm/);
  assert.match(html, /font-size: 2.500mm/);
  assert.match(ticketHtml([], 58), /font-size: 2.604mm/);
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
  await printer.print({ printerName: TEST_PRINTER, widthMm: 58, lines: ['Uno', 'Dos'] });
  await printer.print({ printerName: TEST_PRINTER, widthMm: 80, lines: ['Tres'] });
  assert.equal(fs.readFileSync(path.join(dir, 'tickets', 'ticket-001.txt'), 'utf8'), `${TEST_PRINTER}\n58 mm\nUno\nDos\n`);
  assert.ok(fs.existsSync(path.join(dir, 'tickets', 'ticket-002.txt')));
  await assert.rejects(printer.print({ printerName: OFF_PRINTER, widthMm: 80, lines: [] }), /apagada/);
  fs.writeFileSync(path.join(dir, 'tickets', DISCONNECTED_FILE), '');
  await assert.rejects(printer.print({ printerName: TEST_PRINTER, widthMm: 80, lines: [] }), /desconectó/);
});
