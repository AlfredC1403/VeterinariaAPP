import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOCETOS_DIR, designErrorPage, listDesigns, readDesign } from '../../src/services/designs.js';
import { designScale } from '../../public/js/shared/design-scale.js';

async function fakeBocetos(manifest, files) {
  const dir = await mkdtemp(join(tmpdir(), 'bocetos-'));
  await mkdir(join(dir, 'src/designs'), { recursive: true });
  await mkdir(join(dir, 'designs'));
  await writeFile(join(dir, 'src/designs/designs.json'), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, 'designs', name), content);
  return dir;
}

const MANIFEST = [
  { id: 'a', name: 'A', file: 'bocetos-a.html', description: 'Primero' },
  { id: 'b', name: 'B', file: 'bocetos-b.html', description: 'Sin generar' },
];

test('listDesigns devuelve solo los diseños con archivo generado, sin el nombre del archivo', async () => {
  const dir = await fakeBocetos(MANIFEST, { 'bocetos-a.html': '<p>a</p>' });
  try {
    assert.deepEqual(await listDesigns(dir), [{ id: 'a', name: 'A', description: 'Primero' }]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('readDesign lee el archivo del diseño y devuelve null si no existe o no está generado', async () => {
  const dir = await fakeBocetos(MANIFEST, { 'bocetos-a.html': '<p>a</p>' });
  try {
    assert.equal(await readDesign('a', dir), '<p>a</p>');
    assert.equal(await readDesign('b', dir), null);
    assert.equal(await readDesign('../../package.json', dir), null);
    assert.equal(await readDesign('desconocido', dir), null);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('los tres diseños del repositorio están generados', async () => {
  const designs = await listDesigns(BOCETOS_DIR);
  assert.deepEqual(
    designs.map((d) => d.id),
    ['current', 'terracotta', 'green'],
  );
  for (const design of designs) assert.match(await readDesign(design.id), new RegExp(`data-design="${design.id}"`));
});

test('designErrorPage arma una página con el mensaje escapado y el camino de vuelta', () => {
  const page = designErrorPage('La <sesión> "terminó" & ya');
  assert.match(page, /^<!doctype html>/);
  assert.ok(page.includes('<p>La &lt;sesión&gt; &quot;terminó&quot; &amp; ya</p>'));
  assert.ok(!page.includes('<sesión>'));
  assert.match(page, /<a href="\/#\/disenos">web de inventario<\/a>/);
});

test('designScale achica el boceto de escritorio solo si cabe legible', () => {
  const desktop = { desktopWidth: 1440, minScale: 0.7 };
  assert.equal(designScale({ ...desktop, stageWidth: 1120 }), 1120 / 1440);
  assert.equal(designScale({ ...desktop, stageWidth: 1008 }), 0.7);
  assert.equal(designScale({ ...desktop, stageWidth: 1007 }), 1, 'más chico no se leería: se ve el diseño de tableta');
  assert.equal(designScale({ ...desktop, stageWidth: 1440 }), 1);
  assert.equal(designScale({ ...desktop, stageWidth: 1600 }), 1);
  assert.equal(designScale({ ...desktop, stageWidth: 0 }), 1);
  assert.equal(designScale({ stageWidth: 1000, desktopWidth: NaN, minScale: 0.6 }), 1, 'sin el token no se escala');
});
