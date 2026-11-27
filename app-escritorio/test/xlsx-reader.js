// Abre un .xlsx en las pruebas con la exigencia de Excel: descomprime el zip con zlib, compara cada encabezado local con
// el del directorio, revisa el CRC y los tamaños, exige que cada XML esté bien formado y que las partes estén declaradas,
// y lee las hojas.
import zlib from 'node:zlib';

const UTF8_NAMES = 0x0800;

const unescape = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

// { nombre: Buffer } con cada archivo del zip.
export function readZip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('No es un archivo zip');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('Directorio del zip dañado');
    const central = {
      flags: buffer.readUInt16LE(at + 8),
      method: buffer.readUInt16LE(at + 10),
      crc: buffer.readUInt32LE(at + 16),
      compressed: buffer.readUInt32LE(at + 20),
      size: buffer.readUInt32LE(at + 24),
    };
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localAt = buffer.readUInt32LE(at + 42);
    const nameBytes = buffer.subarray(at + 46, at + 46 + nameLength);
    const name = nameBytes.toString('utf8');
    if (buffer.readUInt32LE(localAt) !== 0x04034b50) throw new Error(`Encabezado local dañado en ${name}`);
    const local = {
      flags: buffer.readUInt16LE(localAt + 6),
      method: buffer.readUInt16LE(localAt + 8),
      crc: buffer.readUInt32LE(localAt + 14),
      compressed: buffer.readUInt32LE(localAt + 18),
      size: buffer.readUInt32LE(localAt + 22),
    };
    const localNameLength = buffer.readUInt16LE(localAt + 26);
    const localName = buffer.subarray(localAt + 30, localAt + 30 + localNameLength);
    for (const field of Object.keys(central)) {
      if (local[field] !== central[field]) throw new Error(`${field} distinto en el encabezado local y el directorio de ${name}`);
    }
    if (!localName.equals(nameBytes)) throw new Error(`Nombre distinto en el encabezado local y el directorio de ${name}`);
    if (nameBytes.some((b) => b > 0x7f) && !(central.flags & UTF8_NAMES)) throw new Error(`${name} sin la marca de UTF-8`);
    const dataAt = localAt + 30 + localNameLength + buffer.readUInt16LE(localAt + 28);
    const raw = buffer.subarray(dataAt, dataAt + central.compressed);
    if (raw.length !== central.compressed) throw new Error(`Datos cortados en ${name}`);
    const data = central.method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (data.length !== central.size) throw new Error(`Tamaño distinto en ${name}`);
    if (zlib.crc32(data) !== central.crc) throw new Error(`CRC distinto en ${name}`);
    files[name] = data;
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/;
const NAME = '[A-Za-z_][\\w.:-]*';
const ATTRIBUTE = new RegExp(`^\\s+(${NAME})\\s*=\\s*"([^"<]*)"`);
const ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/;

// Revisa lo que haría Excel al abrir la parte: etiquetas balanceadas, atributos entre comillas sin repetir, sin < ni &
// sueltos y sin caracteres que un XML no admite. Lanza un error que dice dónde.
export function assertWellFormedXml(xml, where = 'XML') {
  const fail = (why, at) => {
    throw new Error(`${where} mal formado: ${why} cerca de ${JSON.stringify(xml.slice(Math.max(0, at - 30), at + 30))}`);
  };
  const bad = XML_FORBIDDEN.exec(xml);
  if (bad) fail('carácter no admitido', bad.index);
  let at = 0;
  if (xml.startsWith('<?xml')) at = xml.indexOf('?>') + 2;
  const open = [];
  let roots = 0;
  while (at < xml.length) {
    const lt = xml.indexOf('<', at);
    const text = xml.slice(at, lt < 0 ? xml.length : lt);
    const loose = ENTITY.exec(text);
    if (loose) fail('& suelto en el texto', at + loose.index);
    if (text.includes('>')) fail('> suelto en el texto', at + text.indexOf('>'));
    if (!open.length && text.trim()) fail('texto fuera del elemento raíz', at);
    if (lt < 0) break;
    const gt = xml.indexOf('>', lt);
    if (gt < 0) fail('etiqueta sin cerrar', lt);
    const tag = xml.slice(lt + 1, gt);
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim();
      if (open.pop() !== name) fail(`cierre de ${name} sin abrir`, lt);
    } else {
      const self = tag.endsWith('/');
      const body = self ? tag.slice(0, -1) : tag;
      const name = new RegExp(`^${NAME}`).exec(body)?.[0];
      if (!name) fail('etiqueta sin nombre', lt);
      let rest = body.slice(name.length);
      const seen = new Set();
      for (let m = ATTRIBUTE.exec(rest); m; m = ATTRIBUTE.exec(rest)) {
        if (seen.has(m[1])) fail(`atributo ${m[1]} repetido`, lt);
        seen.add(m[1]);
        if (ENTITY.test(m[2])) fail(`& suelto en el atributo ${m[1]}`, lt);
        rest = rest.slice(m[0].length);
      }
      if (rest.trim()) fail(`atributo mal escrito en <${name}>`, lt);
      if (!open.length) roots += 1;
      if (roots > 1) fail('más de un elemento raíz', lt);
      if (!self) open.push(name);
    }
    at = gt + 1;
  }
  if (open.length) fail(`${open.at(-1)} sin cerrar`, xml.length);
  if (roots !== 1) fail('sin elemento raíz', 0);
}

const columnIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

const CONTENT_TYPES = {
  '/xl/workbook.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  '/xl/styles.xml': 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
};
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Las partes que Excel exige declaradas: el tipo de cada una en [Content_Types].xml y la relación de cada hoja y de los
// estilos en el libro.
function assertParts(files, sheetCount) {
  const types = files['[Content_Types].xml'].toString('utf8');
  const overrides = Object.fromEntries(
    [...types.matchAll(/<Override PartName="([^"]+)" ContentType="([^"]+)"\/>/g)].map((m) => [m[1], m[2]]),
  );
  const wanted = { ...CONTENT_TYPES };
  for (let i = 1; i <= sheetCount; i += 1) wanted[`/xl/worksheets/sheet${i}.xml`] = SHEET_TYPE;
  for (const [part, type] of Object.entries(wanted)) {
    if (overrides[part] !== type) throw new Error(`Falta el tipo de ${part} en [Content_Types].xml`);
    if (!files[part.slice(1)]) throw new Error(`Falta ${part}`);
  }
  if (!/<Relationship Id="rId1" Type="[^"]+\/officeDocument" Target="xl\/workbook.xml"\/>/.test(files['_rels/.rels'].toString('utf8'))) {
    throw new Error('Falta la relación del libro en _rels/.rels');
  }
  const rels = files['xl/_rels/workbook.xml.rels'].toString('utf8');
  const targets = Object.fromEntries(
    [...rels.matchAll(/<Relationship Id="([^"]+)" Type="([^"]+)" Target="([^"]+)"\/>/g)].map((m) => [m[1], [m[2], m[3]]]),
  );
  if (!Object.values(targets).some(([type, target]) => type === `${REL_NS}/styles` && target === 'styles.xml')) {
    throw new Error('Falta la relación de los estilos en el libro');
  }
  return targets;
}

// Qué índices de estilo de celda son negrita, según styles.xml.
function boldStyles(stylesXml) {
  const fonts = [.../<fonts[^>]*>(.*?)<\/fonts>/s.exec(stylesXml)[1].matchAll(/<font>(.*?)<\/font>/g)].map((m) => m[1].includes('<b/>'));
  const xfs = [.../<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(stylesXml)[1].matchAll(/<xf [^>]*fontId="(\d+)"/g)];
  return xfs.map((m) => fonts[Number(m[1])]);
}

// Las hojas en orden, cada una con sus filas: un número para las celdas numéricas, texto para las demás y null para las
// vacías. styles tiene el índice de estilo de cada celda y bold si es negrita, en la misma posición.
export function readXlsx(buffer) {
  const files = readZip(buffer);
  for (const [name, data] of Object.entries(files)) {
    if (/\.(xml|rels)$/.test(name)) assertWellFormedXml(data.toString('utf8'), name);
  }
  const text = (name) => files[name]?.toString('utf8') ?? '';
  const workbook = text('xl/workbook.xml');
  const entries = [...workbook.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)" r:id="([^"]+)"\/>/g)];
  const targets = assertParts(files, entries.length);
  const isBold = boldStyles(text('xl/styles.xml'));
  const sheets = entries.map(([, rawName, , rid]) => {
    const name = unescape(rawName);
    const target = targets[rid]?.[1];
    if (!target) throw new Error(`La hoja ${name} no tiene relación`);
    const xml = text(`xl/${target}`);
    const rows = [];
    const styles = [];
    const bold = [];
    for (const row of xml.matchAll(/<row r="(\d+)">(.*?)<\/row>/g)) {
      const r = Number(row[1]) - 1;
      rows[r] = [];
      styles[r] = [];
      bold[r] = [];
      for (const cell of row[2].matchAll(/<c r="([A-Z]+)(\d+)"(?: s="(\d+)")?( t="inlineStr")?>(.*?)<\/c>/g)) {
        if (Number(cell[2]) !== r + 1) throw new Error(`Celda ${cell[1]}${cell[2]} en la fila ${r + 1}`);
        const c = columnIndex(cell[1]);
        rows[r][c] = cell[4] ? unescape(/<t[^>]*>(.*?)<\/t>/s.exec(cell[5])[1]) : Number(/<v>(.*?)<\/v>/.exec(cell[5])[1]);
        styles[r][c] = Number(cell[3] ?? 0);
        if (isBold[styles[r][c]] === undefined) throw new Error(`Estilo ${styles[r][c]} que no existe en ${name}`);
        bold[r][c] = isBold[styles[r][c]];
      }
    }
    const filled = Array.from(rows, (row) => Array.from(row ?? [], (v) => v ?? null));
    const pane = /<pane ySplit="(\d+)" topLeftCell="([A-Z]+)(\d+)"/.exec(xml);
    if (pane && (pane[2] !== 'A' || Number(pane[3]) !== Number(pane[1]) + 1)) {
      throw new Error(`La hoja ${name} fija ${pane[1]} filas pero empieza a desplazarse en ${pane[2]}${pane[3]}`);
    }
    const widths = [...xml.matchAll(/<col min="\d+" max="\d+" width="(\d+)"/g)].map((m) => Number(m[1]));
    return { name, rows: filled, styles, bold, freezeRows: pane ? Number(pane[1]) : 0, widths, xml };
  });
  return { files, sheets };
}
