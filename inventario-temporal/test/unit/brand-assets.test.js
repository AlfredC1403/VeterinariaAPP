import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url), 'utf8');
const ICON_DIR = new URL('../../../docs/marca/icono-app/', import.meta.url);
const token = async (name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(await read('css/tokens.css'))[1];
// Ancho y alto del encabezado IHDR de un PNG.
const pngSize = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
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
const { packIco, PNG_SIZES, ICO_SIZES } = await import('../../../docs/marca/rasterizar-icono.mjs');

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

test('los SVG de la marca no superan el peso máximo', async () => {
  // Si docs/marca/vectorizar.py cambia y el peso se dispara, hay que revisarlo antes de publicar.
  assert.ok(Buffer.byteLength(await read('img/logo.svg')) < 180_000);
  assert.ok(Buffer.byteLength(await read('favicon.svg')) < 20_000);
});
