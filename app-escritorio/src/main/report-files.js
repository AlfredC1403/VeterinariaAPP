// El reporte en PDF y en Excel (plan, Fase 9): todas las filas de buildReport, con el resumen, el periodo, la sucursal,
// cuándo se generó y quién. Las cifras salen de formatCell, el mismo formato de la pantalla (RD-25).
import { NUMERIC_TYPES, formatCell } from '../renderer/js/shared/reports.js';
import { formatDate, formatDateTime } from '../renderer/js/shared/format.js';
import { QUANTITY_SCALE } from '../renderer/js/shared/quantity.js';
import { createWorkbook } from './xlsx.js';

export const REPORT_FORMATS = {
  pdf: { extension: 'pdf', filter: 'PDF' },
  xlsx: { extension: 'xlsx', filter: 'Libro de Excel' },
};

// Con 6 columnas o más en alguna tabla, el PDF va horizontal para que las cifras no se partan.
const LANDSCAPE_COLUMNS = 6;
// En Excel, los datos que la pantalla pone debajo del principal van en su propia columna. Los que no llevan nombre en
// la pantalla toman este.
const NOTE_HEADERS = {
  code: 'Código',
  state: 'Estado de la caja',
  createdAt: 'Fecha y hora',
  identity: 'Identidad',
  kind: 'Tipo',
  rate: 'Porcentaje',
  differenceCents: 'Diferencia',
};
// Ancho de columna en Excel, en caracteres.
const MIN_WIDTH = 8;
const MAX_WIDTH = 60;

const escapeHtml = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

// Días que cubre el reporte, o el día en que se calculó si no es por periodo.
function reportDays(period, at) {
  if (!period) return formatDate(at);
  return period.from === period.to ? period.from : `${period.from} a ${period.to}`;
}

// "Reporte de ventas 2026-11-01 a 2026-11-30.pdf".
export function reportFileName(title, period, at, format) {
  return `Reporte de ${lowerFirst(title)} ${reportDays(period, at)}.${REPORT_FORMATS[format].extension}`;
}

// Las líneas de arriba del archivo. meta: { branchName, userName, generatedAt }.
export function reportHeader(report, meta) {
  return [
    `Sucursal: ${meta.branchName}`,
    report.period ? `Periodo: ${report.period.label}` : `Al ${formatDateTime(report.asOf)}`,
    `Generado el ${formatDateTime(meta.generatedAt)} por ${meta.userName}`,
  ];
}

const summaryText = (item) => formatCell({ key: 'value', type: item.type, empty: item.empty }, item);

export const pdfLandscape = (report) => report.sections.some((s) => s.columns.length >= LANDSCAPE_COLUMNS);

function pdfCell(column, row) {
  const notes = (column.notes ?? [])
    .map((n) => [n, formatCell(n, row)])
    .filter(([, text]) => text !== '')
    .map(([n, text]) => `<span class="note">${escapeHtml(n.label ? `${n.label}: ${text}` : text)}</span>`);
  return escapeHtml(formatCell(column, row)) + notes.join('');
}

function pdfTable(s) {
  const numeric = (c) => (NUMERIC_TYPES.has(c.type) ? ' class="num"' : '');
  const head = s.columns.map((c) => `<th scope="col"${numeric(c)}>${escapeHtml(c.label)}</th>`).join('');
  const body = s.rows
    .map(
      (row) =>
        `<tr${row.voided ? ' class="voided"' : ''}>${s.columns.map((c) => `<td${numeric(c)}>${pdfCell(c, row)}</td>`).join('')}</tr>`,
    )
    .join('');
  const totals = s.totals
    ? `<tfoot><tr>${s.columns
        .map((c, i) =>
          i === 0
            ? `<th scope="row">${escapeHtml(s.totals.label)}</th>`
            : `<td${numeric(c)}>${Object.hasOwn(s.totals.values, c.key) ? escapeHtml(formatCell(c, s.totals.values)) : ''}</td>`,
        )
        .join('')}</tr></tfoot>`
    : '';
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${totals}</table>`;
}

// La página que se imprime en PDF. Se imprime sola, sin la hoja de estilos de la app: el negro y los grises sobre blanco
// son los de una hoja impresa y se escriben aquí, como en la página del ticket.
export function reportHtml(report, meta) {
  const title = `Reporte de ${lowerFirst(report.title)}`;
  const sections = report.sections
    .map(
      (s) =>
        `<section><h2>${escapeHtml(s.title)}</h2>${s.note ? `<p class="section-note">${escapeHtml(s.note)}</p>` : ''}${
          s.rows.length ? pdfTable(s) : `<p class="empty">${escapeHtml(s.empty)}</p>`
        }</section>`,
    )
    .join('');
  const summary = report.summary
    .map((item) => `<tr><th scope="row">${escapeHtml(item.label)}</th><td class="num">${escapeHtml(summaryText(item))}</td></tr>`)
    .join('');
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title>
<style>
@page { size: letter ${pdfLandscape(report) ? 'landscape' : 'portrait'}; }
html, body { margin: 0; background: #fff; color: #000; }
body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 9pt; line-height: 1.3; }
h1 { font-size: 16pt; margin: 0 0 4pt; }
h2 { font-size: 11pt; margin: 14pt 0 4pt; break-after: avoid; }
.meta { margin: 0; }
.section-note { margin: 0 0 6pt; color: #333; font-size: 8pt; break-after: avoid; }
.empty { margin: 0; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tfoot { display: table-row-group; }
tr { break-inside: avoid; }
th, td { text-align: left; vertical-align: top; padding: 3pt 4pt; border-bottom: 0.5pt solid #999; }
thead th { border-bottom: 1pt solid #000; }
tfoot th, tfoot td { font-weight: bold; border-top: 1pt solid #000; }
.num { text-align: right; white-space: nowrap; }
.note { display: block; color: #333; font-size: 8pt; }
.voided td { color: #555; font-style: italic; }
.summary { width: auto; min-width: 50%; }
.summary th { font-weight: normal; padding-right: 16pt; }
</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
${reportHeader(report, meta)
  .map((line) => `<p class="meta">${escapeHtml(line)}</p>`)
  .join('\n')}
<section><h2>Resumen</h2><table class="summary"><tbody>${summary}</tbody></table></section>
${sections}
</body></html>`;
}

// Pie de cada página del PDF, que Chromium llena con el número de página.
export function pdfFooter(report) {
  return `<div style="width: 100%; font-size: 8pt; padding: 0 10mm; display: flex; justify-content: space-between; font-family: 'Segoe UI', Arial, sans-serif;"><span>${escapeHtml(
    `Reporte de ${lowerFirst(report.title)}`,
  )}</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;
}

// Columnas de una sección en Excel: cada dato en su columna y, junto a la primera cantidad con unidad, la unidad.
export function sheetColumns(section) {
  const columns = [];
  let unitShown = false;
  for (const c of section.columns) {
    columns.push({ ...c, header: c.label });
    if (c.unitKey && !unitShown) {
      columns.push({ key: c.unitKey, type: 'text', header: 'Unidad' });
      unitShown = true;
    }
    for (const n of c.notes ?? []) {
      columns.push({ ...n, header: n.label ?? NOTE_HEADERS[n.key] });
      if (n.unitKey && !unitShown) {
        columns.push({ key: n.unitKey, type: 'text', header: 'Unidad' });
        unitShown = true;
      }
    }
  }
  return columns;
}

// Entero escalado como número decimal exacto en texto: 125050 con escala 100 da "1250.50" (RD-26).
function decimal(value, scale) {
  const digits = String(scale).length - 1;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / scale);
  const fraction = String(abs % scale).padStart(digits, '0');
  return `${value < 0 ? '-' : ''}${whole}${digits ? `.${fraction}` : ''}`;
}

const MONEY_TYPES = new Set(['money', 'signedMoney', 'balance', 'difference']);

// Celda de Excel: los montos en lempiras, las cantidades y los conteos como números; lo demás, como el texto de la
// pantalla.
export function sheetCell(column, row, extra = {}) {
  const value = row[column.key];
  if (value === null || value === undefined || value === '') return column.empty ? { text: column.empty, ...extra } : null;
  if (MONEY_TYPES.has(column.type)) return { number: decimal(value, 100), format: column.type, ...extra };
  if (column.type === 'count') return { number: String(value), format: 'count', ...extra };
  if (column.type === 'quantity') {
    const fraction = value % QUANTITY_SCALE !== 0;
    const number = decimal(value, QUANTITY_SCALE).replace(/\.?0+$/, '');
    return { number, format: fraction ? 'quantityFraction' : 'quantity', ...extra };
  }
  return { text: formatCell(column, row), ...extra };
}

const shownText = (cell) => (cell ? (cell.text ?? cell.number) : '');

function widthsOf(rows) {
  const widths = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      // Los montos se ven con "L " y separador de miles.
      const length = cell?.number !== undefined ? shownText(cell).length + 6 : shownText(cell).length;
      widths[i] = Math.max(widths[i] ?? MIN_WIDTH, Math.min(length + 2, MAX_WIDTH));
    });
  }
  return widths;
}

function summarySheet(report, meta) {
  const rows = [
    [{ text: `Reporte de ${lowerFirst(report.title)}`, title: true }],
    ...reportHeader(report, meta).map((line) => [{ text: line }]),
    [],
    [{ text: 'Resumen', bold: true }],
    ...report.summary.map((item) => [
      { text: item.label },
      item.type === 'text' || item.value === null ? { text: summaryText(item) } : sheetCell({ key: 'value', type: item.type }, item),
    ]),
  ];
  const table = rows.slice(5);
  return { name: 'Resumen', rows, widths: widthsOf(table) };
}

function sectionSheet(report, meta, section) {
  const columns = sheetColumns(section);
  const top = [
    [{ text: `${report.title}: ${section.title}`, title: true }],
    [{ text: reportHeader(report, meta)[1] }],
    ...(section.note ? [[{ text: section.note }]] : []),
    [],
  ];
  const header = columns.map((c) => ({ text: c.header, bold: true }));
  const body = section.rows.length ? section.rows.map((row) => columns.map((c) => sheetCell(c, row))) : [[{ text: section.empty }]];
  const totals = section.totals
    ? [
        columns.map((c, i) => {
          if (i === 0) return { text: section.totals.label, bold: true };
          return Object.hasOwn(section.totals.values, c.key) ? sheetCell(c, section.totals.values, { bold: true }) : null;
        }),
      ]
    : [];
  const table = [header, ...(section.rows.length ? body : []), ...totals];
  return {
    name: section.title,
    rows: [...top, header, ...body, ...totals],
    widths: widthsOf(table),
    freezeRows: top.length + 1,
  };
}

// El libro de Excel: una hoja con el resumen y una hoja por sección, con todas sus filas.
export function reportWorkbook(report, meta) {
  return createWorkbook([summarySheet(report, meta), ...report.sections.map((s) => sectionSheet(report, meta, s))], meta.generatedAt);
}
