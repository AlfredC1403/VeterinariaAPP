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
  reportName,
  reportWorkbook,
  sheetCell,
  sheetColumns,
} from '../../src/main/report-files.js';
import { DOWNLOAD_RUNNING, SAVE_MESSAGES, saveMessage, withExtension } from '../../src/main/report-download.js';
import { PRINT_COLORS, PRINT_SIZES } from '../../src/main/print-tokens.js';
import { assertWellFormedXml, readXlsx, readZip } from '../xlsx-reader.js';
import { REPORTS } from '../../src/renderer/js/shared/reports.js';

const at = new Date('2026-11-27T16:30:00.000Z');
const meta = { branchName: 'Principal', userName: 'Ana <Cajera>', generatedAt: at };
// Signos que el HTML y el XML tienen que escapar. Van en el título de una sección, la etiqueta del total, el texto de la
// sección vacía, el nombre de una columna y un dato de debajo.
const SIGNS = '<&>"';
const SIGNS_HTML = '&lt;&amp;&gt;&quot;';

// Reporte con 30 filas, una anulada, textos con signos de HTML y una columna con datos debajo.
function sample({ columns = 4, voidedApart = false } = {}) {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    code: i === 1 ? `V-002 ${SIGNS}` : `V-${String(i + 1).padStart(3, '0')}`,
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
    { key: 'count', label: `Veces ${SIGNS}`, type: 'count' },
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
        title: `Productos ${SIGNS}`,
        columns: cols,
        rows,
        totals: { label: `Total ${SIGNS}`, values: { totalCents: 12345 } },
        empty: 'No hay.',
        note: 'Nota de la "tabla".',
        voidedApart,
      },
      {
        key: 'none',
        title: 'Servicios',
        columns: cols.slice(0, 2),
        rows: [],
        totals: null,
        empty: `No se vendieron servicios ${SIGNS}.`,
        note: null,
        voidedApart: false,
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
  // Excel compara el encabezado local de cada archivo con el del directorio: CRC, tamaños y la marca de UTF-8.
  const tampered = (offset, change) => {
    const copy = Buffer.from(zip);
    change(copy, offset);
    return copy;
  };
  const centralAt = zip.readUInt32LE(zip.length - 22 + 16);
  assert.throws(() => readZip(tampered(14, (b, o) => b.writeUInt32LE(0, o))), /crc distinto/);
  assert.throws(() => readZip(tampered(18, (b, o) => b.writeUInt32LE(b.readUInt32LE(o) + 1, o))), /compressed distinto/);
  assert.throws(() => readZip(tampered(centralAt + 24, (b, o) => b.writeUInt32LE(b.readUInt32LE(o) + 1, o))), /size distinto/);
  assert.throws(() => readZip(tampered(6, (b, o) => b.writeUInt16LE(0, o))), /flags distinto/);
  assert.throws(() => readZip(tampered(centralAt + 8, (b, o) => b.writeUInt16LE(0, o))), /flags distinto/);
});

test('la revisión de XML de las pruebas rechaza lo que Excel no abre', () => {
  assertWellFormedXml('<?xml version="1.0"?>\n<a x="1"><b/>t &amp; &#39; &#x41;<c y="&lt;"></c></a>');
  for (const bad of [
    '<a>&</a>',
    '<a x="<">',
    '<a x=1/>',
    '<a><b></a></b>',
    '<a>',
    '<a/><b/>',
    '<a x="1" x="2"/>',
    '<a>\u0001</a>',
    '<a>></a>',
  ]) {
    assert.throws(() => assertWellFormedXml(bad), /mal formado/, bad);
  }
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
  assert.equal(escapeXml('<a b="c">&\u0001\ufffe\uffff.'), '&lt;a b=&quot;c&quot;&gt;&amp;.');
  assert.doesNotThrow(() => assertWellFormedXml(`<a b="${escapeXml('<&>"\u0000\uffff')}">${escapeXml('x\ufffe<&>')}</a>`));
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
  assert.deepEqual(
    REPORTS.map((r) => reportFileName(r.title, r.periodic ? month : null, at, 'pdf')),
    [
      'Reporte Cierre de caja 2026-11-01 a 2026-11-30.pdf',
      'Reporte Ventas 2026-11-01 a 2026-11-30.pdf',
      'Reporte Ganancia 2026-11-01 a 2026-11-30.pdf',
      'Reporte Cuentas por cobrar 2026-11-01 a 2026-11-30.pdf',
      'Reporte Descuentos y devoluciones 2026-11-01 a 2026-11-30.pdf',
      'Reporte Salidas de caja 2026-11-01 a 2026-11-30.pdf',
      'Reporte Inventario 2026-11-27.pdf',
      'Reporte Por vencer y vencidos 2026-11-27.pdf',
      'Reporte Por acabarse 2026-11-27.pdf',
      'Reporte Más vendidos y sin movimiento 2026-11-01 a 2026-11-30.pdf',
      'Reporte Pérdidas y ajustes 2026-11-01 a 2026-11-30.pdf',
    ],
  );
  assert.equal(reportName('Por acabarse'), 'Reporte Por acabarse');
  assert.equal(
    reportFileName('Cierre de caja', { from: '2026-11-15', to: '2026-11-15' }, at, 'xlsx'),
    'Reporte Cierre de caja 2026-11-15.xlsx',
  );
  // Sin periodo, el día en la sucursal: 2026-11-28 a las 00:30 UTC todavía es 27 en Honduras.
  assert.equal(reportFileName('Inventario', null, new Date('2026-11-28T00:30:00.000Z'), 'xlsx'), 'Reporte Inventario 2026-11-27.xlsx');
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
  for (const message of [...Object.values(SAVE_MESSAGES), DOWNLOAD_RUNNING]) {
    assert.doesNotMatch(message, /\bE[A-Z]{3,}\b/);
    assert.doesNotMatch(message, /error|—/i);
    assert.doesNotMatch(message, /(?<!\p{L})(usted|tú|tu|puedes|debes)(?!\p{L})/iu);
  }
});

test('la página del PDF escapa los textos y trae todas las filas, el resumen y el encabezado', () => {
  const report = sample();
  const html = reportHtml(report, { ...meta, branchName: `Principal ${SIGNS}` });
  assert.doesNotMatch(html, /<script>/);
  // Cada texto con signos sale escapado: título de la sección, encabezado, dato de debajo, total, sección vacía y sucursal.
  assert.equal(html.includes(SIGNS), false);
  assert.equal(html.split(SIGNS_HTML).length - 1, 6);
  assert.match(html, /<h2>Productos &lt;&amp;&gt;&quot;<\/h2>/);
  assert.match(html, /<th scope="col" class="num">Veces &lt;&amp;&gt;&quot;<\/th>/);
  assert.match(html, /<span class="note">V-002 &lt;&amp;&gt;&quot;<\/span>/);
  assert.match(html, /<p class="meta">Sucursal: Principal &lt;&amp;&gt;&quot;<\/p>/);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &#39;Ñandú&#39;/);
  assert.match(html, /Generado el 2026-11-27 10:30 por Ana &lt;Cajera&gt;/);
  assert.match(html, /Periodo: noviembre de 2026 \(2026-11-01 a 2026-11-30\)/);
  assert.match(html, /<title>Reporte Ventas<\/title>/);
  assert.match(html, /<h1>Reporte Ventas<\/h1>/);
  assert.match(html, /Total &lt;vendido&gt;<\/th><td class="num">L 812.50/);
  assert.match(html, /Faltantes \(0\)<\/th><td class="num">Sin cierres/);
  // Las 30 filas, no solo una página, con el dato de debajo en su celda.
  const body = /<tbody>(.*?)<\/tbody>/s.exec(html.split('<h2>Productos')[1])[1];
  assert.equal(body.match(/<tr/g).length, 30);
  assert.match(body, /Producto 30<span class="note">V-030<\/span><span class="note">Cantidad: 30.5 pastillas<\/span>/);
  assert.match(body, /<td class="num">-L 1,250.50<\/td>/);
  assert.match(body, /<tr class="voided"><td>Producto 4/);
  assert.match(
    html,
    /<tfoot><tr><th scope="row">Total &lt;&amp;&gt;&quot;<\/th><td class="num">L 123.45<\/td><td class="num"><\/td><td><\/td><\/tr><\/tfoot>/,
  );
  assert.match(html, /<h2>Servicios<\/h2><p class="empty">No se vendieron servicios &lt;&amp;&gt;&quot;.<\/p>/);
  assert.match(html, /Nota de la &quot;tabla&quot;./);
  assert.match(html, /@page \{ size: letter portrait; \}/);
  assert.match(html, /thead \{ display: table-header-group; \}/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /—/);
  // Los colores y las medidas salen de print-tokens.js (RD-15).
  assert.match(html, new RegExp(`color: ${PRINT_COLORS.ink};`));
  assert.match(html, new RegExp(`font-size: ${PRINT_SIZES.body};`));
  assert.doesNotMatch(html.replace(/<style>.*<\/style>/s, ''), /#[0-9a-f]{3,6}\b/i);

  // Con 6 columnas en una tabla, horizontal.
  assert.equal(pdfLandscape(report), false);
  assert.equal(pdfLandscape(sample({ columns: 6 })), true);
  assert.match(reportHtml(sample({ columns: 6 }), meta), /size: letter landscape/);
  const footer = pdfFooter({ title: 'Más <vendidos>' });
  assert.match(footer, /Reporte Más &lt;vendidos&gt;.*class="pageNumber".*class="totalPages"/);
  assert.match(footer, new RegExp(`font-size: ${PRINT_SIZES.small};`));
  assert.doesNotMatch(footer, /'Segoe UI'/);
});

test('un reporte sin periodo dice a qué hora se calculó', () => {
  const report = { ...sample(), period: null, asOf: '2026-11-27T16:00:00.000Z' };
  assert.deepEqual(reportHeader(report, meta), [
    'Sucursal: Principal',
    'Al 2026-11-27 10:00',
    'Generado el 2026-11-27 10:30 por Ana <Cajera>',
  ]);
});

const HEADER_LINES = [
  ['Sucursal: Principal'],
  ['Periodo: noviembre de 2026 (2026-11-01 a 2026-11-30)'],
  ['Generado el 2026-11-27 10:30 por Ana <Cajera>'],
];

test('el libro de Excel trae una hoja de resumen y una por sección, con números que se pueden sumar', () => {
  const report = sample();
  const columns = sheetColumns(report.sections[0]);
  assert.deepEqual(
    columns.map((c) => c.header),
    ['Producto', 'Código', 'Cantidad', 'Unidad', 'Total', `Veces ${SIGNS}`, 'Estado'],
  );
  const { files, sheets } = readXlsx(reportWorkbook(report, meta));
  assert.match(files['[Content_Types].xml'].toString(), /sheet3\.xml/);
  assert.deepEqual(
    sheets.map((s) => s.name),
    ['Resumen', `Productos ${SIGNS}`, 'Servicios'],
  );

  const [summary, lines, none] = sheets;
  assert.deepEqual(summary.rows.slice(0, 4), [['Reporte Ventas'], ...HEADER_LINES]);
  assert.deepEqual(summary.rows.slice(6), [
    ['Ventas', 30],
    ['Total <vendido>', 812.5],
    ['Faltantes (0)', 'Sin cierres'],
    ['Cantidad mínima', '10'],
  ]);

  // Cada hoja dice la sucursal, el periodo y quién la generó; después, el encabezado de la tabla, fijo y en negrita, las
  // 30 filas y el total en negrita.
  assert.deepEqual(lines.rows.slice(0, 4), [[`Ventas: Productos ${SIGNS}`], ...HEADER_LINES]);
  assert.equal(lines.rows[4][0], 'Nota de la "tabla".');
  assert.equal(lines.freezeRows, 7);
  assert.deepEqual(lines.rows[6], ['Producto', 'Código', 'Cantidad', 'Unidad', 'Total', `Veces ${SIGNS}`, 'Estado']);
  assert.ok(lines.bold[6].every(Boolean), 'encabezado en negrita');
  assert.ok(!lines.bold[7].some(Boolean), 'filas sin negrita');
  assert.equal(lines.rows.length, 7 + 30 + 1);
  assert.deepEqual(lines.rows[7], ['<script>alert("x")</script> & \'Ñandú\'', 'V-001', 1.5, 'pastilla', -1250.5, 0]);
  assert.deepEqual(lines.rows[8].slice(0, 2), ['Producto 2', `V-002 ${SIGNS}`]);
  assert.deepEqual(lines.rows[10], ['Producto 4', 'V-004', 4.5, 'pastilla', -950.5, 3, 'Anulada']);
  assert.deepEqual(lines.rows[36], ['Producto 30', 'V-030', 30.5, 'pastilla', 1649.5, 29]);
  assert.deepEqual(lines.rows[37], [`Total ${SIGNS}`, null, null, null, 123.45]);
  assert.deepEqual([lines.bold[37][0], lines.bold[37][4]], [true, true]);
  assert.ok(lines.widths.every((w) => w >= 8 && w <= 60));
  assert.equal(lines.widths.length, 7);

  // Una sección vacía dice por qué, debajo de su encabezado.
  assert.deepEqual(none.rows.slice(0, 4), [['Ventas: Servicios'], ...HEADER_LINES]);
  assert.deepEqual(none.rows.slice(5), [['Producto', 'Código', 'Cantidad', 'Unidad', 'Total'], [`No se vendieron servicios ${SIGNS}.`]]);
});

test('si las anuladas no cuentan en el total, su monto va en la columna Anulado y SUMA da el total', () => {
  const report = sample({ voidedApart: true });
  report.sections[0].totals.values.totalCents = report.sections[0].rows.filter((r) => !r.voided).reduce((t, r) => t + r.totalCents, 0);
  assert.deepEqual(
    sheetColumns(report.sections[0]).map((c) => c.header),
    ['Producto', 'Código', 'Cantidad', 'Unidad', 'Total', 'Anulado', `Veces ${SIGNS}`, 'Estado'],
  );
  const lines = readXlsx(reportWorkbook(report, meta)).sheets[1];
  const data = lines.rows.slice(lines.freezeRows);
  assert.deepEqual(data[3], ['Producto 4', 'V-004', 4.5, 'pastilla', null, -950.5, 3, 'Anulada']);
  assert.deepEqual(data[4].slice(4, 6), [-850.5, null]);
  const total = data.at(-1);
  assert.deepEqual([total[0], total[4], total[5] ?? null], [`Total ${SIGNS}`, 6935.5, null]);
  const sum = data.slice(0, -1).reduce((t, r) => t + Math.round((r[4] ?? 0) * 100), 0);
  assert.equal(sum, 693550);
  // Sin filas anuladas no hace falta la columna.
  const clean = sample({ voidedApart: true });
  clean.sections[0].rows = clean.sections[0].rows.filter((r) => !r.voided);
  assert.equal(
    sheetColumns(clean.sections[0]).some((c) => c.header === 'Anulado'),
    false,
  );
});

test('un monto que no es entero no se escribe en el Excel', () => {
  assert.throws(() => sheetCell({ key: 'm', type: 'money' }, { m: 12.5 }), TypeError);
  assert.throws(() => sheetCell({ key: 'q', type: 'quantity' }, { q: 2 ** 53 }), TypeError);
});
