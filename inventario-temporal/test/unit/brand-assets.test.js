import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url), 'utf8');
const viewBox = (svg) => /viewBox="([^"]+)"/.exec(svg)[1].split(' ').map(Number);

test('los SVG de la marca no cargan nada de afuera ni ejecutan código', async () => {
  for (const path of ['img/logo.svg', 'favicon.svg']) {
    const svg = await read(path);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /, path);
    assert.doesNotMatch(svg, /<script|<image|<foreignObject|href=|\bon\w+=/i, path);
  }
});

test('el logo conserva la proporción del JPG del cliente y tiene nombre', async () => {
  const svg = await read('img/logo.svg');
  const [, , width, height] = viewBox(svg);
  assert.equal(width / height, 1280 / 944);
  assert.match(svg, /<title>Veterinaria Castro<\/title>/);
  assert.deepEqual(svg.match(/fill="#[0-9a-f]{6}"/g), ['fill="#000000"', 'fill="#902310"', 'fill="#4a0a05"']);
});

test('el favicon es cuadrado y tiene fondo crema para las pestañas oscuras', async () => {
  const svg = await read('favicon.svg');
  const [, , width, height] = viewBox(svg);
  assert.equal(width, height);
  assert.match(svg, /<rect [^>]*fill="#fdfbf7"\/>/);
});

test('los SVG de la marca pesan lo que se midió al generarlos', async () => {
  // Si docs/marca/vectorizar.py cambia y el peso se dispara, hay que revisarlo antes de publicar.
  assert.ok(Buffer.byteLength(await read('img/logo.svg')) < 180_000);
  assert.ok(Buffer.byteLength(await read('favicon.svg')) < 20_000);
});
