import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  amountRow,
  centerText,
  sampleSale,
  ticketColumns,
  ticketLines,
  ticketWidthProblem,
  TICKET_WIDTH_PROBLEM,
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

test('el monto va a la derecha y, si no cabe junto al texto, baja al renglón siguiente', () => {
  assert.deepEqual(amountRow('Total', 'L 10.00', 20), ['Total        L 10.00']);
  assert.deepEqual(amountRow('Descuentos de las líneas', '-L 52.50', 20, '  '), [
    '  Descuentos de las',
    '  líneas',
    '            -L 52.50',
  ]);
  assert.equal(amountRow('Total', 'L 10.00', 13)[0].length, 13);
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
  const html = ticketHtml(['<b>Perro & gato</b>'], 80, 48);
  assert.match(html, /&lt;b&gt;Perro &amp; gato&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /size: 80mm 18.4mm/);
  assert.match(html, /font-size: 2.500mm/);
  assert.match(ticketHtml([], 58, 32), /font-size: 2.604mm/);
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
