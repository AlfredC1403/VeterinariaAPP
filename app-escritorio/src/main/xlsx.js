// Libro de Excel (.xlsx) con lo mínimo que piden Excel y LibreOffice: hojas con texto y números, negrita, formatos de
// número, anchos de columna y encabezado fijo. Se arma a mano sobre createZip (RD-40).
import { createZip } from './zip.js';

// Formatos de número de Excel: positivo;negativo;cero. Muestran los montos como la pantalla (RD-25) sin dejar de ser
// números que se pueden sumar.
export const NUMBER_FORMATS = {
  general: null,
  money: '"L "#,##0.00;-"L "#,##0.00',
  signedMoney: '+"L "#,##0.00;-"L "#,##0.00;"L "0.00',
  balance: '"L "#,##0.00;"L "#,##0.00" a favor"',
  difference: '"Sobran L "#,##0.00;"Faltan L "#,##0.00;"Cuadra"',
  count: '#,##0',
  quantity: '#,##0',
  quantityFraction: '#,##0.0##',
};
const FORMAT_KEYS = Object.keys(NUMBER_FORMATS);
// Fuentes: normal, negrita para encabezados y totales, y más grande para el título de la hoja.
const FONTS = { normal: 0, bold: 1, title: 2 };
const FIRST_CUSTOM_FORMAT = 164;
// Excel no admite nombres de hoja de más de 31 caracteres ni con estos signos.
const SHEET_NAME_MAX = 31;
const SHEET_NAME_FORBIDDEN = /[[\]:*?/\\]/g;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Quita también los caracteres que un XML no admite: los de control y U+FFFE y U+FFFF.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
export const escapeXml = (text) =>
  String(text).replace(CONTROL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "A", "B", ... "Z", "AA": la letra de la columna en una referencia como B4.
export function columnLetter(index) {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// Nombre de hoja válido y distinto de los ya usados: se corta en la última palabra que cabe.
export function sheetName(title, used) {
  let base = String(title).replace(SHEET_NAME_FORBIDDEN, ' ').replace(/\s+/g, ' ').trim() || 'Hoja';
  if (base.length > SHEET_NAME_MAX) {
    const cut = base.slice(0, SHEET_NAME_MAX + 1);
    const space = cut.lastIndexOf(' ');
    base = (space > 0 ? cut.slice(0, space) : base.slice(0, SHEET_NAME_MAX)).trim();
  }
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) {
    const suffix = ` ${n}`;
    name = `${base.slice(0, SHEET_NAME_MAX - suffix.length)}${suffix}`;
  }
  used.add(name.toLowerCase());
  return name;
}

function styleIndex(cell) {
  const font = cell.title ? FONTS.title : cell.bold ? FONTS.bold : FONTS.normal;
  const format = cell.number !== undefined ? FORMAT_KEYS.indexOf(cell.format ?? 'general') : 0;
  if (format < 0) throw new Error(`Formato de número desconocido: ${cell.format}`);
  return font * FORMAT_KEYS.length + format;
}

function cellXml(cell, ref) {
  const style = styleIndex(cell);
  const s = style ? ` s="${style}"` : '';
  if (cell.number !== undefined) return `<c r="${ref}"${s}><v>${cell.number}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
}

function sheetXml(sheet) {
  const freeze = sheet.freezeRows
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freezeRows}" topLeftCell="A${sheet.freezeRows + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '';
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row.map((cell, c) => (cell ? cellXml(cell, `${columnLetter(c)}${r + 1}`) : '')).join('');
      return cells ? `<row r="${r + 1}">${cells}</row>` : '';
    })
    .join('');
  return `${XML_HEAD}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">${freeze}${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

function stylesXml() {
  const custom = FORMAT_KEYS.map((key, i) => [key, i]).filter(([key]) => NUMBER_FORMATS[key]);
  const numFmts = custom
    .map(([key, i]) => `<numFmt numFmtId="${FIRST_CUSTOM_FORMAT + i}" formatCode="${escapeXml(NUMBER_FORMATS[key])}"/>`)
    .join('');
  const fonts = [
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="14"/><name val="Calibri"/></font>',
  ];
  const xfs = [];
  for (let font = 0; font < fonts.length; font += 1) {
    FORMAT_KEYS.forEach((key, i) => {
      const id = NUMBER_FORMATS[key] ? FIRST_CUSTOM_FORMAT + i : 0;
      const apply = `${id ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}`;
      xfs.push(`<xf numFmtId="${id}" fontId="${font}" fillId="0" borderId="0" xfId="0"${apply}/>`);
    });
  }
  return (
    `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}"><numFmts count="${custom.length}">${numFmts}</numFmts>` +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  );
}

// sheets: [{ name, rows, widths, freezeRows }]. Cada fila es una lista de celdas o null; una celda es { text } o
// { number, format } (number como texto con punto decimal, para no pasar por un decimal flotante), con bold o title.
export function createWorkbook(sheets, modified = new Date()) {
  const used = new Set();
  const named = sheets.map((sheet) => ({ ...sheet, name: sheetName(sheet.name, used) }));
  const files = [
    {
      name: '[Content_Types].xml',
      data:
        `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        named
          .map(
            (_s, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      data:
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data:
        `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>` +
        named.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data:
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        named.map((_s, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${named.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: stylesXml() },
    ...named.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) })),
  ];
  return createZip(files, modified);
}
