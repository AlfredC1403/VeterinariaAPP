import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createZip } from '../../src/main/zip.js';
import { NUMBER_FORMATS, columnLetter, createWorkbook, escapeXml, sheetName } from '../../src/main/xlsx.js';
import {
  pdfFooter,
  pdfLandscape,
  reportFileName,
  reportHeader,
  reportHtml,
  reportWorkbook,
  sheetCell,
  sheetColumns,
} from '../../src/main/report-files.js';
import { SAVE_MESSAGES, saveMessage, withExtension } from '../../src/main/report-download.js';
import { readXlsx, readZip } from '../xlsx-reader.js';

const at = new Date('2026-11-27T16:30:00.000Z');
const meta = { branchName: 'Principal', userName: 'Ana <Cajera>', generatedAt: at };

// Reporte con 30 filas, una anulada, textos con signos de HTML y una columna con datos debajo.
function sample({ columns = 4 } = {}) {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    code: `V-${String(i + 1).padStart(3, '0')}`,
    name: i === 0 ? '<script>alert("x")</script> & \'Ñandú\'' : `Producto ${i + 1}`,
    unit: 'pastilla',
    qtyMilli: 1500 + i * 1000,
    totalCents: -125050 + i * 10000,
    count: i,
    ...(i === 3 ? { voided: true, status: 'Anulada' } : { status: '' }),
  }));
  const cols = [
    {
      key: 'name',
      label: 'Producto',
      type: 'text',
      notes: [
        { key: 'code', type: 'text', label: null },
        { key: 'qtyMilli', type: 'quantity', label: 'Cantidad', unitKey: 'unit' },
      ],
    },
    { key: 'totalCents', label: 'Total', type: 'money' },
    { key: 'count', label: 'Veces', type: 'count' },
    { key: 'status', label: 'Estado', type: 'text' },
    { key: 'code', label: 'Venta', type: 'text' },
    { key: 'name', label: 'Otra', type: 'text' },
  ].slice(0, columns);
  return {
    key: 'ventas',
    title: 'Ventas',
    period: { from: '2026-11-01', to: '2026-11-30', label: 'noviembre de 2026 (2026-11-01 a 2026-11-30)' },
    asOf: null,
    summary: [
      { label: 'Ventas', value: 30, type: 'count' },
      { label: 'Total <vendido>', value: 81250, type: 'money' },
      { label: 'Faltantes (0)', value: null, type: 'money', empty: 'Sin cierres' },
      { label: 'Cantidad mínima', value: '10', type: 'text' },
    ],
    sections: [
      {
        key: 'lines',
        title: 'Productos',
        columns: cols,
        rows,
        totals: { label: 'Total', values: { totalCents: 12345 } },
        empty: 'No hay.',
        note: 'Nota de la "tabla".',
      },
      {
        key: 'none',
        title: 'Servicios',
        columns: cols.slice(0, 2),
        rows: [],
        totals: null,
        empty: 'No se vendieron servicios.',
        note: null,
      },
    ],
  };
}

test('el zip guarda cada archivo comprimido y se vuelve a abrir igual', () => {
  const big = 'renglón '.repeat(5000);
  const zip = createZip(
    [
      { name: 'a.txt', data: 'hola' },
      { name: 'carpeta/ñ.xml', data: Buffer.from(big) },
      { name: 'vacío', data: '' },
    ],
    new Date(2026, 10, 27, 10, 30, 14),
  );
  const files = readZip(zip);
  assert.deepEqual(Object.keys(files), ['a.txt', 'carpeta/ñ.xml', 'vacío']);
  assert.equal(files['a.txt'].toString(), 'hola');
  assert.equal(files['carpeta/ñ.xml'].toString(), big);
  assert.equal(files['vacío'].length, 0);
  assert.ok(zip.length < big.length / 10, 'comprime');
  // La fecha va en el formato de MS-DOS: 2026-11-27 10:30:14.
  assert.equal(zip.readUInt16LE(12), ((2026 - 1980) << 9) | (11 << 5) | 27);
  assert.equal(zip.readUInt16LE(10), (10 << 11) | (30 << 5) | 7);
  // Un zip dañado no se abre como si estuviera bien.
  const broken = Buffer.from(zip);
  broken[40] ^= 0xff;
  assert.throws(() => readZip(broken));
});

test('las hojas de Excel tienen nombres válidos, letras de columna y texto escapado', () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetter), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  const used = new Set();
  assert.equal(sheetName('Servicios cobrados a otro precio', used), 'Servicios cobrados a otro');
  assert.equal(sheetName('Resumen', used), 'Resumen');
  assert.equal(sheetName('resumen', used), 'resumen 2');
  assert.equal(sheetName('a/b:c*d?[e]', used), 'a b c d e');
  assert.equal(sheetName('X'.repeat(40), used), 'X'.repeat(31));
  assert.equal(sheetName('X'.repeat(40), used), `${'X'.repeat(29)} 2`);
  assert.equal(sheetName('   ', used), 'Hoja');
  assert.equal(escapeXml('<a b="c">&\u0001'), '&lt;a b=&quot;c&quot;&gt;&amp;');
  assert.throws(() => createWorkbook([{ name: 'X', rows: [[{ number: '1', format: 'otro' }]] }]), /Formato de número desconocido/);
});

test('cada celda de Excel lleva el número exacto en lempiras o en su unidad, o el texto de la pantalla', () => {
  const row = { m: -125050, s: 5, b: -5000, d: -25, q: 2500, qi: 3000, c: 1250, t: 'Hola', dt: '2026-11-15T15:00:00.000Z', r: 1050 };
  assert.deepEqual(sheetCell({ key: 'm', type: 'money' }, row), { number: '-1250.50', format: 'money' });
  assert.deepEqual(sheetCell({ key: 's', type: 'signedMoney' }, row), { number: '0.05', format: 'signedMoney' });
  assert.deepEqual(sheetCell({ key: 'b', type: 'balance' }, row), { number: '-50.00', format: 'balance' });
  assert.deepEqual(sheetCell({ key: 'd', type: 'difference' }, row, { bold: true }), { number: '-0.25', format: 'difference', bold: true });
  assert.deepEqual(sheetCell({ key: 'q', type: 'quantity' }, row), { number: '2.5', format: 'quantityFraction' });
  assert.deepEqual(sheetCell({ key: 'qi', type: 'quantity' }, row), { number: '3', format: 'quantity' });
  assert.deepEqual(sheetCell({ key: 'q', type: 'quantity' }, { q: -125 }), { number: '-0.125', format: 'quantityFraction' });
  assert.deepEqual(sheetCell({ key: 'c', type: 'count' }, row), { number: '1250', format: 'count' });
  assert.deepEqual(sheetCell({ key: 't', type: 'text' }, row), { text: 'Hola' });
  assert.deepEqual(sheetCell({ key: 'dt', type: 'datetime' }, row), { text: '2026-11-15 09:00' });
  assert.deepEqual(sheetCell({ key: 'r', type: 'rate' }, row), { text: '10.5 %' });
  assert.equal(sheetCell({ key: 'nada', type: 'money' }, row), null);
  assert.deepEqual(sheetCell({ key: 'nada', type: 'date', empty: 'Sin ventas' }, row), { text: 'Sin ventas' });
  assert.equal(sheetCell({ key: 't', type: 'text' }, { t: '' }), null);
  // Los formatos muestran los montos como la pantalla: L 1,250.50, a favor, sobran y faltan.
  assert.match(NUMBER_FORMATS.money, /^"L "#,##0\.00/);
  assert.match(NUMBER_FORMATS.balance, /a favor/);
  assert.match(NUMBER_FORMATS.difference, /Sobran.*Faltan.*Cuadra/);
});

test('el nombre del archivo dice el reporte y sus días', () => {
  const month = { from: '2026-11-01', to: '2026-11-30', label: 'noviembre de 2026 (2026-11-01 a 2026-11-30)' };
  assert.equal(reportFileName('Ventas', month, at, 'pdf'), 'Reporte de ventas 2026-11-01 a 2026-11-30.pdf');
  assert.equal(
    reportFileName('Cierre de caja', { from: '2026-11-15', to: '2026-11-15' }, at, 'xlsx'),
    'Reporte de cierre de caja 2026-11-15.xlsx',
  );
  // Sin periodo, el día en la sucursal: 2026-11-28 a las 00:30 UTC todavía es 27 en Honduras.
  assert.equal(reportFileName('Inventario', null, new Date('2026-11-28T00:30:00.000Z'), 'xlsx'), 'Reporte de inventario 2026-11-27.xlsx');
  assert.equal(withExtension('C:/Reportes/ventas', 'pdf'), 'C:/Reportes/ventas.pdf');
  assert.equal(withExtension('/home/ana/Reporte.PDF', 'pdf'), '/home/ana/Reporte.PDF');
  assert.equal(withExtension('/home/ana/Reporte.pdf', 'xlsx'), '/home/ana/Reporte.pdf.xlsx');
});

test('un fallo al guardar dice qué hacer según la causa', () => {
  const error = (code) => Object.assign(new Error('x'), { code });
  assert.equal(saveMessage(error('EBUSY')), SAVE_MESSAGES.busy);
  assert.equal(saveMessage(error('EPERM')), SAVE_MESSAGES.busy);
  assert.equal(saveMessage(error('EACCES')), SAVE_MESSAGES.busy);
  assert.equal(saveMessage(error('ENOENT')), SAVE_MESSAGES.missing);
  assert.equal(saveMessage(error('ENOSPC')), SAVE_MESSAGES.full);
  assert.equal(saveMessage(error('EIO')), SAVE_MESSAGES.other);
  assert.equal(saveMessage(new Error('sin código')), SAVE_MESSAGES.other);
  for (const message of Object.values(SAVE_MESSAGES)) {
    assert.doesNotMatch(message, /\bE[A-Z]{3,}\b/);
    assert.doesNotMatch(message, /error|—/i);
    assert.doesNotMatch(message, /(?<!\p{L})(usted|tú|tu|puedes|debes)(?!\p{L})/iu);
  }
});

test('la página del PDF escapa los textos y trae todas las filas, el resumen y el encabezado', () => {
  const report = sample();
  const html = reportHtml(report, meta);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &#39;Ñandú&#39;/);
  assert.match(html, /Generado el 2026-11-27 10:30 por Ana &lt;Cajera&gt;/);
  assert.match(html, /Periodo: noviembre de 2026 \(2026-11-01 a 2026-11-30\)/);
  assert.match(html, /Sucursal: Principal/);
  assert.match(html, /Total &lt;vendido&gt;<\/th><td class="num">L 812.50/);
  assert.match(html, /Faltantes \(0\)<\/th><td class="num">Sin cierres/);
  // Las 30 filas, no solo una página, con el dato de debajo en su celda.
  const body = /<tbody>(.*?)<\/tbody>/s.exec(html.split('<h2>Productos</h2>')[1])[1];
  assert.equal(body.match(/<tr/g).length, 30);
  assert.match(body, /Producto 30<span class="note">V-030<\/span><span class="note">Cantidad: 30.5 pastillas<\/span>/);
  assert.match(body, /<td class="num">-L 1,250.50<\/td>/);
  assert.match(body, /<tr class="voided"><td>Producto 4/);
  assert.match(html, /<tfoot><tr><th scope="row">Total<\/th><td class="num">L 123.45<\/td><td class="num"><\/td><td><\/td><\/tr><\/tfoot>/);
  assert.match(html, /<h2>Servicios<\/h2><p class="empty">No se vendieron servicios.<\/p>/);
  assert.match(html, /Nota de la &quot;tabla&quot;./);
  assert.match(html, /@page \{ size: letter portrait; \}/);
  assert.match(html, /thead \{ display: table-header-group; \}/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /—/);

  // Con 6 columnas en una tabla, horizontal.
  assert.equal(pdfLandscape(report), false);
  assert.equal(pdfLandscape(sample({ columns: 6 })), true);
  assert.match(reportHtml(sample({ columns: 6 }), meta), /size: letter landscape/);
  assert.match(pdfFooter({ title: 'Más <vendidos>' }), /Reporte de más &lt;vendidos&gt;.*class="pageNumber".*class="totalPages"/);
});

test('un reporte sin periodo dice a qué hora se calculó', () => {
  const report = { ...sample(), period: null, asOf: '2026-11-27T16:00:00.000Z' };
  assert.deepEqual(reportHeader(report, meta), [
    'Sucursal: Principal',
    'Al 2026-11-27 10:00',
    'Generado el 2026-11-27 10:30 por Ana <Cajera>',
  ]);
});

test('el libro de Excel trae una hoja de resumen y una por sección, con números que se pueden sumar', () => {
  const report = sample();
  const columns = sheetColumns(report.sections[0]);
  assert.deepEqual(
    columns.map((c) => c.header),
    ['Producto', 'Código', 'Cantidad', 'Unidad', 'Total', 'Veces', 'Estado'],
  );
  const { files, sheets } = readXlsx(reportWorkbook(report, meta));
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml']) {
    assert.ok(files[part], part);
  }
  assert.match(files['[Content_Types].xml'].toString(), /sheet3\.xml/);
  assert.deepEqual(
    sheets.map((s) => s.name),
    ['Resumen', 'Productos', 'Servicios'],
  );

  const [summary, lines, none] = sheets;
  assert.deepEqual(summary.rows.slice(0, 4), [
    ['Reporte de ventas'],
    ['Sucursal: Principal'],
    ['Periodo: noviembre de 2026 (2026-11-01 a 2026-11-30)'],
    ['Generado el 2026-11-27 10:30 por Ana <Cajera>'],
  ]);
  assert.deepEqual(summary.rows.slice(6), [
    ['Ventas', 30],
    ['Total <vendido>', 812.5],
    ['Faltantes (0)', 'Sin cierres'],
    ['Cantidad mínima', '10'],
  ]);

  // El encabezado de la tabla queda fijo y en negrita; después, las 30 filas y el total.
  assert.equal(lines.freezeRows, 5);
  assert.deepEqual(lines.rows[4], ['Producto', 'Código', 'Cantidad', 'Unidad', 'Total', 'Veces', 'Estado']);
  assert.ok(
    lines.styles[4].every((s) => s >= 8 && s < 16),
    'negrita',
  );
  assert.equal(lines.rows.length, 5 + 30 + 1);
  assert.deepEqual(lines.rows[5], ['<script>alert("x")</script> & \'Ñandú\'', 'V-001', 1.5, 'pastilla', -1250.5, 0]);
  assert.deepEqual(lines.rows[8], ['Producto 4', 'V-004', 4.5, 'pastilla', -950.5, 3, 'Anulada']);
  assert.deepEqual(lines.rows[34], ['Producto 30', 'V-030', 30.5, 'pastilla', 1649.5, 29]);
  assert.deepEqual(lines.rows[35], ['Total', null, null, null, 123.45]);
  assert.equal(lines.rows[2][0], 'Nota de la "tabla".');
  assert.ok(lines.widths.every((w) => w >= 8 && w <= 60));
  assert.equal(lines.widths.length, 7);

  // Una sección vacía dice por qué, debajo de su encabezado.
  assert.deepEqual(none.rows.slice(3), [['Producto', 'Código', 'Cantidad', 'Unidad', 'Total'], ['No se vendieron servicios.']]);
});
