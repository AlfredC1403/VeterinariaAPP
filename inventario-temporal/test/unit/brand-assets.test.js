import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url), 'utf8');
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

test('el favicon es cuadrado y tiene fondo crema para las pestañas oscuras', async () => {
  const svg = await read('favicon.svg');
  const [, , width, height] = viewBox(svg);
  assert.equal(width, height);
  const paper = /--color-paper: (#[0-9a-f]{6});/.exec(await read('css/tokens.css'))[1];
  assert.equal(/<rect [^>]*fill="(#[0-9a-f]{6})"\/>/.exec(svg)[1], paper);
});

test('los SVG de la marca no superan el peso máximo', async () => {
  // Si docs/marca/vectorizar.py cambia y el peso se dispara, hay que revisarlo antes de publicar.
  assert.ok(Buffer.byteLength(await read('img/logo.svg')) < 180_000);
  assert.ok(Buffer.byteLength(await read('favicon.svg')) < 20_000);
});
