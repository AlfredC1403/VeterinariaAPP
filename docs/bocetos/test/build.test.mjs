import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build, bundle, parseModule } from '../build.mjs';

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
  assert.ok(!/url\('\/fonts\//.test(html), 'una fuente no quedó incrustada');
  assert.ok(!html.includes("'/img/logo.svg'"), 'el logo no quedó incrustado');
});
