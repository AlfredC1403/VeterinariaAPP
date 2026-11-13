import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, bundle, fontFace, parseModule, withoutFontFaces } from '../build.mjs';

const files = (map) => (path) => {
  const key = Object.keys(map).find((name) => resolve(name) === path);
  if (!key) throw new Error(`No existe ${path}`);
  return map[key];
};

test('parseModule lee imports con alias y exports con nombre', () => {
  const info = parseModule(
    "import { a, b as c } from './x.js';\nexport function f() {}\nexport const g = 1;\nexport async function h() {}\nexport class K {}\n",
  );
  assert.deepEqual(info.imports, [
    {
      names: [
        { imported: 'a', local: 'a' },
        { imported: 'b', local: 'c' },
      ],
      from: './x.js',
    },
  ]);
  assert.deepEqual(info.exports, ['f', 'g', 'h', 'K']);
});

test('parseModule rechaza export default, export { } y import sin llaves', () => {
  assert.throws(() => parseModule('export default 1;\n'), /exports con nombre/);
  assert.throws(() => parseModule('const a = 1;\nexport { a };\n'), /exports con nombre/);
  assert.throws(() => parseModule("export * from './x.js';\n"), /exports con nombre/);
  assert.throws(() => parseModule("import x from './x.js';\n"), /import \{/);
});

test('parseModule acepta comillas dobles y un comentario al final, y falla con cualquier otro import', () => {
  const info = parseModule('import { a } from "./x.js"; // nota\nimport {\n  b,\n  c as d,\n} from \'./y.js\';\n');
  assert.deepEqual(
    info.imports.map((i) => i.from),
    ['./x.js', './y.js'],
  );
  assert.throws(() => parseModule("import { a } from './x.js'; const b = 1;\n"), /import \{/);
  assert.throws(() => parseModule("import './estilos.css';\n"), /import \{/);
  assert.throws(() => parseModule("  import * as x from './x.js';\n"), /import \{/);
});

test('el código de los bocetos empaquetado es JavaScript válido', () => {
  const main = join(dirname(fileURLToPath(import.meta.url)), '../src/main.js');
  const code = bundle(main);
  assert.ok(!/^\s*(import|export)\b/m.test(code), 'quedó un import o export dentro del paquete');
  assert.doesNotThrow(() => new Function(code));
});

test('bundle ordena las dependencias y respeta los alias', () => {
  const code = bundle(
    'main.js',
    files({
      'main.js': "import { value as v } from './dep.js';\nexport const out = v + 1;\n",
      'dep.js': 'export const value = 41;\n',
    }),
  );
  assert.ok(code.indexOf('dep.js') < code.indexOf('main.js'));
  assert.match(code, /const \{ value: v \} = __m0;/);
  const run = new Function(
    `${code.replace("(() => {\n'use strict';", "return (() => {\n'use strict';").replace(/\}\)\(\);$/, 'return __m1;\n})();')}`,
  );
  assert.equal(run().out, 42);
});

test('bundle avisa si falta un export', () => {
  assert.throws(
    () => bundle('main.js', files({ 'main.js': "import { missing } from './dep.js';\n", 'dep.js': 'export const value = 1;\n' })),
    /no exporta missing/,
  );
});

test('bundle detecta importaciones circulares', () => {
  assert.throws(
    () =>
      bundle(
        'a.js',
        files({
          'a.js': "import { b } from './b.js';\nexport const a = 1;\n",
          'b.js': "import { a } from './a.js';\nexport const b = 2;\n",
        }),
      ),
    /Importación circular/,
  );
});

test('build deja un solo HTML sin referencias externas', () => {
  const html = build();
  assert.ok(!html.includes('/* ESTILOS */') && !html.includes('/* CODIGO */') && !html.includes('FAVICON'));
  assert.ok(!/\bsrc="(?!data:)/.test(html), 'una imagen o script apunta a un archivo externo');
  assert.ok(!/url\(['"]?(\/fonts|@fontsource)\//.test(html), 'una fuente no quedó incrustada');
  assert.ok(html.includes("font-family: 'Source Sans 3'"), 'falta la fuente del tema');
  assert.equal(html.match(/@font-face/g).length, 3, 'solo van las tres fuentes del tema');
  assert.ok(!html.includes("'/img/logo.svg'"), 'el logo no quedó incrustado');
});

test('withoutFontFaces quita las fuentes y deja el resto', () => {
  const css = "@font-face {\n  font-family: 'A';\n  src: url('/fonts/a.woff2');\n}\n:root {\n  --x: 1px;\n}\n";
  assert.equal(withoutFontFaces(css), ':root {\n  --x: 1px;\n}\n');
});

test('fontFace incrusta la fuente con comillas simples o dobles', () => {
  const file = '@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff2';
  for (const css of [`src: url('${file}');`, `src: url("${file}");`]) {
    assert.match(fontFace(css), /^src: url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\);$/);
  }
});
