import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url), 'utf8');
const ICON_DIR = new URL('../../../docs/marca/icono-app/', import.meta.url);
const token = async (name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(await read('css/tokens.css'))[1];
// Ancho y alto del encabezado IHDR de un PNG.
const pngSize = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
// Color #rrggbb del píxel (x, y) de un PNG RGBA de 8 bits, deshaciendo los filtros de cada fila.
function pngPixel(png, x, y) {
  const [width, height] = pngSize(png);
  assert.deepEqual([png.readUInt8(24), png.readUInt8(25), png.readUInt8(28)], [8, 6, 0], 'PNG RGBA de 8 bits sin entrelazado');
  const idat = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  let previous = Buffer.alloc(stride);
  let row;
  for (let r = 0; r <= y && r < height; r++) {
    const filter = raw[r * (stride + 1)];
    row = Buffer.from(raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? row[i - 4] : 0;
      const up = previous[i];
      const upLeft = i >= 4 ? previous[i - 4] : 0;
      const p = left + up - upLeft;
      const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      row[i] = (row[i] + [0, left, up, (left + up) >> 1, paeth][filter]) & 0xff;
    }
    previous = row;
  }
  const [red, green, blue, alpha] = row.subarray(x * 4, x * 4 + 4);
  assert.equal(alpha, 255, `píxel ${x},${y} opaco`);
  return `#${[red, green, blue].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}
const viewBox = (svg) => /viewBox="([^"]+)"/.exec(svg)[1].split(' ').map(Number);

// brandMark() usa document; basta un DOM mínimo para leer los atributos que pone.
class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  append(child) {
    this.children.push(child);
  }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (tag) => new FakeNode(tag), createTextNode: (text) => new FakeNode(text) };
const { brandMark } = await import('../../public/js/ui/brand.js');
const { packIco, readIconSvg, loadChromium, SetupError, MISSING_SVG, MISSING_PLAYWRIGHT, PNG_SIZES, ICO_SIZES } = await import(
  '../../scripts/rasterizar-icono.mjs'
);

const ALLOWED_ELEMENTS = new Set(['svg', 'title', 'path', 'rect', 'clipPath', 'g']);

// Lista blanca: cualquier elemento fuera de la lista, entidades, href o url() externo cuenta como inseguro.
function unsafeParts(svg) {
  const elements = [...new Set([...svg.matchAll(/<([A-Za-z][\w-]*)/g)].map((m) => m[1]))];
  const found = elements.filter((name) => !ALLOWED_ELEMENTS.has(name));
  for (const pattern of [/<!/, /<\?/, /href/i, /\bon\w+=/i, /url\((?!#)/i]) if (pattern.test(svg)) found.push(pattern.source);
  return found;
}

test('los SVG de la marca solo usan elementos de dibujo y no cargan nada de afuera', async () => {
  for (const path of ['img/logo.svg', 'favicon.svg']) {
    const svg = await read(path);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /, path);
    assert.deepEqual(unsafeParts(svg), [], path);
  }
});

test('la revisión de los SVG rechaza estilos, entidades y recursos externos', () => {
  assert.deepEqual(unsafeParts('<svg><style>@import url(https://example.com/x.css);</style></svg>'), ['style', 'url\\((?!#)']);
  assert.deepEqual(unsafeParts('<svg><rect fill="url(https://example.com/p.svg#g)"/></svg>'), ['url\\((?!#)']);
  assert.notDeepEqual(unsafeParts('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>'), []);
  assert.deepEqual(unsafeParts('<svg><g clip-path="url(#c)"><path d="M0 0z"/></g></svg>'), []);
});

test('el logo conserva la proporción del JPG del cliente y tiene nombre', async () => {
  const svg = await read('img/logo.svg');
  const [, , width, height] = viewBox(svg);
  const img = brandMark().children[0];
  assert.equal(width / height, Number(img.attributes.width) / Number(img.attributes.height));
  assert.equal(img.attributes.src, '/img/logo.svg');
  assert.match(svg, /<title>Veterinaria Castro<\/title>/);
  assert.deepEqual(svg.match(/fill="#[0-9a-f]{6}"/g), ['fill="#000000"', 'fill="#902310"', 'fill="#4a0a05"']);
});

test('el favicon es el icono elegido: cuadro rojo de la marca con un cuadro crema dentro', async () => {
  const svg = await read('favicon.svg');
  assert.deepEqual(viewBox(svg), [0, 0, 256, 256]);
  const fills = [...svg.matchAll(/<rect [^>]*fill="(#[0-9a-f]{6})"\/>/g)].map((m) => m[1]);
  assert.deepEqual(fills, [await token('color-brand'), await token('color-paper')]);
  assert.match(svg, /<rect x="16" y="16" width="224" height="224" rx="42" /);
  assert.equal(await readFile(new URL('icono.svg', ICON_DIR), 'utf8'), svg, 'icono-app/icono.svg tiene que ser igual al favicon');
});

test('los PNG del icono de escritorio tienen el tamaño de su nombre', async () => {
  for (const size of PNG_SIZES) {
    const png = await readFile(new URL(`icono-${size}.png`, ICON_DIR));
    assert.deepEqual(pngSize(png), [size, size], `icono-${size}.png`);
  }
});

test('los PNG del icono tienen el borde rojo y el crema de tokens.css', async () => {
  const [brand, paper] = [await token('color-brand'), await token('color-paper')];
  for (const size of PNG_SIZES) {
    const png = await readFile(new URL(`icono-${size}.png`, ICON_DIR));
    // En el lienzo de 256: el borde rojo va de 0 a 16 y el crema de 16 a 40 antes de la herradura.
    const at = (units) => Math.floor((units * size) / 256);
    assert.equal(pngPixel(png, at(8), at(128)), brand, `borde de icono-${size}.png`);
    assert.equal(pngPixel(png, at(28), at(128)), paper, `crema de icono-${size}.png`);
  }
});

test('icono.ico trae los PNG de 16, 24, 32, 48, 64 y 256 px', async () => {
  const ico = await readFile(new URL('icono.ico', ICON_DIR));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, ICO_SIZES.length]);
  for (const [i, size] of ICO_SIZES.entries()) {
    const entry = 6 + 16 * i;
    assert.equal(ico.readUInt8(entry) || 256, size);
    const data = ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + ico.readUInt32LE(entry + 8));
    assert.deepEqual(data, await readFile(new URL(`icono-${size}.png`, ICON_DIR)), `entrada de ${size} px`);
  }
});

test('packIco escribe el directorio con 0 para 256 px y los PNG uno detrás de otro', () => {
  const ico = packIco([
    { size: 16, png: Buffer.from('aaa') },
    { size: 256, png: Buffer.from('bbbbb') },
  ]);
  assert.equal(ico.length, 6 + 32 + 8);
  assert.deepEqual(
    [ico.readUInt8(6), ico.readUInt8(7), ico.readUInt16LE(12), ico.readUInt32LE(14), ico.readUInt32LE(18)],
    [16, 16, 32, 3, 38],
  );
  assert.deepEqual([ico.readUInt8(22), ico.readUInt8(23), ico.readUInt32LE(30), ico.readUInt32LE(34)], [0, 0, 5, 41]);
  assert.equal(ico.subarray(38).toString(), 'aaabbbbb');
});

test('packIco rechaza tamaños mayores que 256 px', () => {
  assert.throws(() => packIco([{ size: 512, png: Buffer.from('x') }]), RangeError);
});

test('sin icono.svg o sin Playwright, el script termina con un mensaje que dice qué hacer', async () => {
  const emptyDir = new URL('../../../docs/marca/no-existe/', import.meta.url);
  await assert.rejects(readIconSvg(emptyDir), (error) => error instanceof SetupError && error.message === MISSING_SVG);
  await assert.rejects(
    loadChromium(() => import('paquete-que-no-existe')),
    (error) => error instanceof SetupError && error.message === MISSING_PLAYWRIGHT,
  );
  await assert.rejects(
    loadChromium(() => Promise.reject(new Error('otro fallo'))),
    (error) => !(error instanceof SetupError),
  );
});

test('los SVG de la marca no superan el peso máximo', async () => {
  // Si docs/marca/vectorizar.py cambia y el peso se dispara, hay que revisarlo antes de publicar.
  assert.ok(Buffer.byteLength(await read('img/logo.svg')) < 180_000);
  assert.ok(Buffer.byteLength(await read('favicon.svg')) < 20_000);
});
