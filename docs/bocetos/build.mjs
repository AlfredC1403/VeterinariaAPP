// Arma un HTML por diseño en docs/bocetos/designs/: cada uno es un solo archivo que se abre con doble clic, sin servidor
// ni internet. Junta los módulos de src/ y los componentes de la web temporal que importan, el CSS y las fuentes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const PUBLIC = join(ROOT, 'inventario-temporal/public');

const IMPORT_PATTERN = /^import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2;[ \t]*(?:\/\/[^\n]*)?$/gm;
const EXPORT_PATTERN = /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;

export function parseModule(source) {
  const imports = [...source.matchAll(IMPORT_PATTERN)].map((m) => ({
    names: m[1]
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [imported, local] = part.split(/\s+as\s+/);
        return { imported, local: local ?? imported };
      }),
    from: m[3],
  }));
  const exports = [...source.matchAll(EXPORT_PATTERN)].map((m) => m[1]);
  if (/^export\s+(default|\{|\*)/m.test(source)) throw new Error('Solo se admiten exports con nombre en la declaración.');
  // Un import que el patrón no reconoce quedaría dentro de la función del módulo y la página no cargaría: mejor fallar aquí.
  const leftover = source.replace(IMPORT_PATTERN, '').match(/^\s*import\b.*$/m);
  if (leftover) throw new Error(`Solo se admite import { ... } from '...'; en una línea propia: ${leftover[0].trim()}`);
  return { imports, exports };
}

// Orden de dependencias primero, cada módulo en su propia función para que sus nombres no choquen.
export function bundle(entry, readFile = (path) => readFileSync(path, 'utf8')) {
  const order = [];
  const ids = new Map();
  const parsed = new Map();

  function visit(path, stack = []) {
    if (ids.has(path)) return;
    if (stack.includes(path)) throw new Error(`Importación circular: ${[...stack, path].join(' -> ')}`);
    const source = readFile(path);
    const info = parseModule(source);
    parsed.set(path, { source, ...info });
    for (const imp of info.imports) visit(resolve(dirname(path), imp.from), [...stack, path]);
    ids.set(path, `__m${order.length}`);
    order.push(path);
  }
  visit(resolve(entry));

  const chunks = order.map((path) => {
    const { source, imports, exports } = parsed.get(path);
    const header = imports
      .map((imp) => {
        const dep = resolve(dirname(path), imp.from);
        const depExports = parsed.get(dep).exports;
        for (const n of imp.names) {
          if (!depExports.includes(n.imported)) throw new Error(`${relative(ROOT, dep)} no exporta ${n.imported}`);
        }
        const list = imp.names.map((n) => (n.local === n.imported ? n.imported : `${n.imported}: ${n.local}`)).join(', ');
        return `const { ${list} } = ${ids.get(dep)};`;
      })
      .join('\n');
    const body = source.replace(IMPORT_PATTERN, '').replace(/^export\s+/gm, '');
    return `// ${relative(ROOT, path)}\nconst ${ids.get(path)} = (() => {\n${header}\n${body}\nreturn { ${exports.join(', ')} };\n})();`;
  });
  return `(() => {\n'use strict';\n${chunks.join('\n\n')}\n})();`;
}

// Las fuentes van en base64 porque los bocetos abren sin internet. Se aceptan las de un paquete @fontsource y las de
// /fonts/ de la web temporal.
export function fontFace(css) {
  return css.replace(/url\((['"])(@fontsource\/|\/fonts\/)([^'"]+)\1\)/g, (_, quote, origin, file) => {
    const path = origin === '/fonts/' ? join(PUBLIC, 'fonts', file) : join(HERE, 'node_modules/@fontsource', file);
    return `url(data:font/woff2;base64,${readFileSync(path).toString('base64')})`;
  });
}

// Un diseño con fonts.css propio no usa las fuentes de tokens.css de la web temporal.
export function withoutFontFaces(css) {
  return css.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
}

function svgDataUri(path) {
  return `data:image/svg+xml;base64,${readFileSync(path).toString('base64')}`;
}

export const DESIGNS = JSON.parse(readFileSync(join(HERE, 'src/designs/designs.json'), 'utf8'));

// Orden de las capas de estilo de un diseño. Las pantallas y los controles son los mismos para todos; lo que cambia es
// lo que está en src/designs/<diseño>/: fuentes, tokens y marco. Sin fonts.css, el diseño usa las fuentes de la web
// temporal, que ya vienen en su tokens.css.
export function styleLayers(id, hasFile = existsSync) {
  const design = (file) => join(HERE, 'src/designs', id, file);
  const fonts = hasFile(design('fonts.css'))
    ? [
        { path: join(PUBLIC, 'css/tokens.css'), transform: withoutFontFaces },
        { path: design('fonts.css'), transform: fontFace },
      ]
    : [{ path: join(PUBLIC, 'css/tokens.css'), transform: fontFace }];
  return [
    ...fonts,
    { path: join(HERE, 'src/styles/tokens.css') },
    { path: design('tokens.css') },
    { path: join(PUBLIC, 'css/app.css') },
    { path: join(HERE, 'src/styles/frame.css') },
    { path: join(HERE, 'src/styles/screens.css') },
    { path: join(HERE, 'src/styles/home.css') },
    { path: design('frame.css') },
  ];
}

export function build(id) {
  const design = DESIGNS.find((d) => d.id === id);
  if (!design) throw new Error(`No existe el diseño ${id}.`);
  const logo = svgDataUri(join(PUBLIC, 'img/logo.svg'));
  const js = bundle(join(HERE, 'src/main.js')).replaceAll("'/img/logo.svg'", `'${logo}'`);
  const css = styleLayers(id)
    .map(({ path, transform = (text) => text }) => transform(readFileSync(path, 'utf8')))
    .join('\n');
  const template = readFileSync(join(HERE, 'src/index.html'), 'utf8');
  if (js.includes('</script')) throw new Error('El código no puede contener </script.');
  return template
    .replace('DESIGN_ID', () => design.id)
    .replace('DESIGN_NAME', () => design.name)
    .replace('/* ESTILOS */', () => css)
    .replace('/* CODIGO */', () => js)
    .replace('FAVICON', () => svgDataUri(join(PUBLIC, 'favicon.svg')));
}

// Sin argumentos escribe un HTML por diseño en designs/. Con --check solo comprueba que los archivos guardados coinciden
// con las fuentes (lo usa el CI).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = false;
  mkdirSync(join(HERE, 'designs'), { recursive: true });
  for (const design of DESIGNS) {
    const out = join(HERE, 'designs', design.file);
    const html = build(design.id);
    if (!check) {
      writeFileSync(out, html);
      console.log(`Listo: ${relative(process.cwd(), out)}`);
    } else if (!existsSync(out) || readFileSync(out, 'utf8') !== html) {
      console.error(`${design.file} no coincide con las fuentes. Ejecutar npm run build y guardar el resultado.`);
      stale = true;
    }
  }
  if (stale) process.exit(1);
  if (check) console.log('Los bocetos coinciden con las fuentes.');
}
