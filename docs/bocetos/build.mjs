// Arma docs/bocetos/bocetos.html: un solo archivo que se abre con doble clic, sin servidor ni internet.
// Junta los módulos de src/ y los componentes de la web temporal que importan, el CSS y las fuentes.
import { readFileSync, writeFileSync } from 'node:fs';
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

// Las fuentes del tema van en base64 porque los bocetos abren sin internet.
export function fontFace(css) {
  return css.replace(/url\((['"])@fontsource\/([^'"]+)\1\)/g, (_, quote, file) => {
    const data = readFileSync(join(HERE, 'node_modules/@fontsource', file)).toString('base64');
    return `url(data:font/woff2;base64,${data})`;
  });
}

// El tema cambia la tipografía, así que las fuentes de tokens.css no se incluyen.
export function withoutFontFaces(css) {
  return css.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
}

function svgDataUri(path) {
  return `data:image/svg+xml;base64,${readFileSync(path).toString('base64')}`;
}

export function build() {
  const logo = svgDataUri(join(PUBLIC, 'img/logo.svg'));
  const js = bundle(join(HERE, 'src/main.js')).replaceAll("'/img/logo.svg'", `'${logo}'`);
  const css = [
    withoutFontFaces(readFileSync(join(PUBLIC, 'css/tokens.css'), 'utf8')),
    fontFace(readFileSync(join(HERE, 'src/theme.css'), 'utf8')),
    readFileSync(join(PUBLIC, 'css/app.css'), 'utf8'),
    readFileSync(join(HERE, 'src/bocetos.css'), 'utf8'),
  ].join('\n');
  const template = readFileSync(join(HERE, 'src/index.html'), 'utf8');
  if (js.includes('</script')) throw new Error('El código no puede contener </script.');
  return template
    .replace('/* ESTILOS */', () => css)
    .replace('/* CODIGO */', () => js)
    .replace('FAVICON', () => svgDataUri(join(PUBLIC, 'favicon.svg')));
}

// Sin argumentos escribe bocetos.html. Con --check solo comprueba que el archivo guardado coincide con las fuentes (lo usa el CI).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = join(HERE, 'bocetos.html');
  const html = build();
  if (process.argv.includes('--check')) {
    if (readFileSync(out, 'utf8') !== html) {
      console.error('bocetos.html no coincide con las fuentes. Ejecutar npm run build y guardar el resultado.');
      process.exit(1);
    }
    console.log('bocetos.html coincide con las fuentes.');
  } else {
    writeFileSync(out, html);
    console.log(`Listo: ${relative(process.cwd(), out)}`);
  }
}
