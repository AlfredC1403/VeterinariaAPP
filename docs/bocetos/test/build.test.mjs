import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { DESIGNS, build, bundle, fontFace, parseModule, styleLayers, withoutFontFaces } from '../build.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');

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

const FONTS = { current: ['Nunito', 4], terracotta: ['Inter', 7], green: ['Plus Jakarta Sans', 4] };

test('build deja un HTML por diseño sin referencias externas y con sus propias fuentes', () => {
  assert.deepEqual(
    DESIGNS.map((d) => d.id),
    Object.keys(FONTS),
  );
  for (const design of DESIGNS) {
    const html = build(design.id);
    assert.ok(!html.includes('/* ESTILOS */') && !html.includes('/* CODIGO */') && !html.includes('FAVICON'));
    assert.ok(html.includes(`data-design="${design.id}"`) && html.includes(`<title>Bocetos ${design.name} ·`));
    assert.ok(!/\bsrc="(?!data:)/.test(html), 'una imagen o script apunta a un archivo externo');
    assert.ok(!/url\(['"]?(\/fonts|@fontsource)\//.test(html), 'una fuente no quedó incrustada');
    const [family, faces] = FONTS[design.id];
    assert.ok(html.includes(`font-family: '${family}'`), `falta la fuente de ${design.id}`);
    assert.equal(html.match(/@font-face/g).length, faces, `${design.id} lleva solo sus fuentes`);
    assert.ok(!html.includes("'/img/logo.svg'"), 'el logo no quedó incrustado');
  }
});

test('build falla con un diseño que no existe', () => {
  assert.throws(() => build('otro'), /No existe el diseño otro/);
});

test('cada diseño tiene sus tokens y su marco, y las capas comunes van entre ellos', () => {
  for (const design of DESIGNS) {
    const layers = styleLayers(design.id).map((l) => l.path);
    for (const file of ['tokens.css', 'frame.css']) {
      assert.ok(existsSync(join(HERE, 'src/designs', design.id, file)), `${design.id}/${file}`);
    }
    const common = layers.indexOf(join(HERE, 'src/styles/tokens.css'));
    assert.ok(layers.at(-1).endsWith(join(design.id, 'frame.css')), 'el marco del diseño va al final');
    assert.equal(
      layers[common + 1],
      join(HERE, 'src/designs', design.id, 'tokens.css'),
      'los tokens del diseño van después de los comunes',
    );
  }
});

test('sin fonts.css el diseño toma las fuentes de la web temporal, sin copiarlas', () => {
  const [own, web] = [true, false].map((has) => styleLayers('x', () => has));
  assert.deepEqual(
    own.slice(0, 2).map((l) => [l.path.split('/').slice(-2).join('/'), l.transform.name]),
    [
      ['css/tokens.css', 'withoutFontFaces'],
      ['x/fonts.css', 'fontFace'],
    ],
  );
  assert.equal(web[0].transform, fontFace);
  assert.equal(web.length, own.length - 1);
  assert.ok(!existsSync(join(HERE, 'src/designs/current/fonts.css')), 'Actual usa las fuentes de la web temporal');
});

// RD-15: fuera de los tokens no se escriben colores; los diseños los toman de sus variables.
test('los estilos comunes y los marcos de los diseños no escriben colores directo', () => {
  const files = [
    'src/styles/frame.css',
    'src/styles/screens.css',
    'src/styles/home.css',
    ...DESIGNS.map((d) => `src/designs/${d.id}/frame.css`),
  ];
  for (const file of files) {
    const css = readFileSync(join(HERE, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `${file} tiene un color escrito directo`);
  }
});

test('withoutFontFaces quita las fuentes y deja el resto', () => {
  const css = "@font-face {\n  font-family: 'A';\n  src: url('/fonts/a.woff2');\n}\n:root {\n  --x: 1px;\n}\n";
  assert.equal(withoutFontFaces(css), ':root {\n  --x: 1px;\n}\n');
});

test('fontFace incrusta la fuente de un paquete o de la web temporal, con comillas simples o dobles', () => {
  for (const file of ['@fontsource/inter/files/inter-latin-400-normal.woff2', '/fonts/nunito-latin-400-normal.woff2']) {
    for (const css of [`src: url('${file}');`, `src: url("${file}");`]) {
      assert.match(fontFace(css), /^src: url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\);$/);
    }
  }
});
