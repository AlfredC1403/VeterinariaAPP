// Página que se manda a la impresora: los renglones del ticket en letra de ancho fijo, del ancho del papel, con sus
// estilos (negrita, total a doble tamaño y líneas).
import { BIG_SCALE, RULE_STYLES, rowDisplayText, rowHeightInLines, ticketColumns } from '../renderer/js/shared/ticket.js';
import { PRINT_COLORS, PRINT_FONTS, PRINT_TICKET } from './print-tokens.js';

const SIDE_MM = 4;
const TOP_MM = 3;
// Espacio al final para que el corte del papel no se coma el último renglón.
const BOTTOM_MM = 12;
const LINE_MM = 3.4;
const MICRONS_PER_MM = 1000;

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Alto y ancho del papel en micras, como los pide Electron: el ticket mide lo que sus renglones.
export function ticketPageSize(rows, widthMm) {
  const lines = rows.reduce((sum, row) => sum + rowHeightInLines(row), 0);
  const heightMm = TOP_MM + lines * LINE_MM + BOTTOM_MM;
  return { width: widthMm * MICRONS_PER_MM, height: Math.ceil(heightMm * MICRONS_PER_MM) };
}

function rowHtml(row) {
  if (RULE_STYLES.has(row.style)) return `<div class="r ${row.style}"></div>`;
  return `<div class="r ${row.style}">${escapeHtml(rowDisplayText(row)) || ' '}</div>`;
}

// La letra se calcula para que los caracteres del renglón llenen el ancho imprimible: una letra de ancho fijo mide 0.6
// de su alto.
export function ticketHtml(rows, widthMm) {
  const printable = widthMm - 2 * SIDE_MM;
  const fontMm = (printable / (ticketColumns(widthMm) * 0.6)).toFixed(3);
  const { height } = ticketPageSize(rows, widthMm);
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
@page { size: ${widthMm}mm ${height / MICRONS_PER_MM}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: ${PRINT_COLORS.paper}; color: ${PRINT_COLORS.ink}; }
main { padding: ${TOP_MM}mm ${SIDE_MM}mm 0; font-family: ${PRINT_FONTS.mono}; font-size: ${fontMm}mm; }
.r { height: ${LINE_MM}mm; line-height: ${LINE_MM}mm; white-space: pre; overflow: hidden; }
.bold, .title, .section { font-weight: bold; }
.big { height: ${BIG_SCALE * LINE_MM}mm; line-height: ${BIG_SCALE * LINE_MM}mm; font-size: ${BIG_SCALE}em; font-weight: bold; text-align: center; }
.rule, .dashed, .thick { display: flex; align-items: center; }
.rule::after, .dashed::after, .thick::after { content: ''; flex: 1; border-top: ${PRINT_TICKET.rule} solid ${PRINT_COLORS.ink}; }
.dashed::after { border-top-style: dashed; }
.thick::after { border-top-width: ${PRINT_TICKET.ruleThick}; }
</style></head>
<body><main>${rows.map(rowHtml).join('\n')}</main></body></html>`;
}
