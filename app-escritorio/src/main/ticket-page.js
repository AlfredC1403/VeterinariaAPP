// Página que se manda a la impresora: los renglones del ticket en letra de ancho fijo, del ancho del papel.
import { ticketColumns } from '../renderer/js/shared/ticket.js';

const SIDE_MM = 4;
const TOP_MM = 3;
// Espacio al final para que el corte del papel no se coma el último renglón.
const BOTTOM_MM = 12;
const LINE_MM = 3.4;
const MICRONS_PER_MM = 1000;

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Alto y ancho del papel en micras, como los pide Electron: el ticket mide lo que sus renglones.
export function ticketPageSize(lineCount, widthMm) {
  const heightMm = TOP_MM + lineCount * LINE_MM + BOTTOM_MM;
  return { width: widthMm * MICRONS_PER_MM, height: Math.ceil(heightMm * MICRONS_PER_MM) };
}

// La letra se calcula para que los caracteres del renglón llenen el ancho imprimible: una letra de ancho fijo mide 0.6
// de su alto. La letra se repite aquí y no sale de tokens.css porque esta página se imprime sola, sin la hoja de estilos.
export function ticketHtml(lines, widthMm) {
  const printable = widthMm - 2 * SIDE_MM;
  const fontMm = (printable / (ticketColumns(widthMm) * 0.6)).toFixed(3);
  const { height } = ticketPageSize(lines.length, widthMm);
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
@page { size: ${widthMm}mm ${height / MICRONS_PER_MM}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
pre { margin: 0; padding: ${TOP_MM}mm ${SIDE_MM}mm 0; font-family: 'Courier New', Courier, monospace; font-size: ${fontMm}mm;
  line-height: ${LINE_MM}mm; white-space: pre; }
</style></head>
<body><pre>${escapeHtml(lines.join('\n'))}</pre></body></html>`;
}
