// Abre un .xlsx en las pruebas: descomprime el zip con zlib, revisa el CRC de cada archivo y lee las hojas.
import zlib from 'node:zlib';

const unescape = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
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
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localAt = buffer.readUInt32LE(at + 42);
    if (buffer.readUInt32LE(localAt) !== 0x04034b50) throw new Error('Encabezado local del zip dañado');
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    const dataAt = localAt + 30 + buffer.readUInt16LE(localAt + 26) + buffer.readUInt16LE(localAt + 28);
    const raw = buffer.subarray(dataAt, dataAt + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (zlib.crc32(data) !== crc) throw new Error(`CRC distinto en ${name}`);
    files[name] = data;
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const columnIndex = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

// Las hojas en orden, cada una con sus filas: un número para las celdas numéricas, texto para las demás y null para las
// vacías. styles tiene el índice de estilo de cada celda, en la misma posición.
export function readXlsx(buffer) {
  const files = readZip(buffer);
  const text = (name) => files[name]?.toString('utf8') ?? '';
  const workbook = text('xl/workbook.xml');
  const names = [...workbook.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)"/g)].map((m) => unescape(m[1]));
  const sheets = names.map((name, i) => {
    const xml = text(`xl/worksheets/sheet${i + 1}.xml`);
    const rows = [];
    const styles = [];
    for (const row of xml.matchAll(/<row r="(\d+)">(.*?)<\/row>/g)) {
      const r = Number(row[1]) - 1;
      rows[r] = [];
      styles[r] = [];
      for (const cell of row[2].matchAll(/<c r="([A-Z]+)\d+"(?: s="(\d+)")?( t="inlineStr")?>(.*?)<\/c>/g)) {
        const c = columnIndex(cell[1]);
        rows[r][c] = cell[3] ? unescape(/<t[^>]*>(.*?)<\/t>/s.exec(cell[4])[1]) : Number(/<v>(.*?)<\/v>/.exec(cell[4])[1]);
        styles[r][c] = Number(cell[2] ?? 0);
      }
    }
    const filled = Array.from(rows, (row) => Array.from(row ?? [], (v) => v ?? null));
    const freeze = /<pane ySplit="(\d+)"/.exec(xml);
    const widths = [...xml.matchAll(/<col min="\d+" max="\d+" width="(\d+)"/g)].map((m) => Number(m[1]));
    return { name, rows: filled, styles, freezeRows: freeze ? Number(freeze[1]) : 0, widths, xml };
  });
  return { files, sheets };
}
