import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELP_PAGES } from '../../src/renderer/js/help/pages.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(js|cjs|html|css)$/.test(entry.name) ? [file] : [];
  });
}

const files = [...sourceFiles(path.join(APP, 'src')), path.join(APP, 'README.md'), path.join(APP, 'NOVEDADES.md')];

// Decisión de Moises: la app remite al administrador, nunca a soporte. Solo se admite 'soporte' como valor del puesto
// del usuario técnico sin clave, que nunca se muestra como aviso.
test('ningún texto de la app ni de sus documentos menciona soporte', () => {
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8').replaceAll("'soporte'", '');
    assert.doesNotMatch(source, /soporte/i, path.relative(APP, file));
  }
});

// Cada aviso abre una entrada de la ayuda entre comillas, con su primera oración.
function inHelp(sentence) {
  return HELP_PAGES.some((page) => page.messages.some((text) => text.startsWith(`"${sentence}`)));
}

function firstSentence(text) {
  const end = text.indexOf('.');
  return end === -1 ? text : text.slice(0, end + 1);
}

test('cada aviso que manda avisar al administrador está en la ayuda (RD-11)', () => {
  const messages = files
    .filter((file) => file.endsWith('.js') && !file.endsWith('pages.js') && !file.endsWith('screen-error.js'))
    .flatMap((file) =>
      [...fs.readFileSync(file, 'utf8').matchAll(/(['"`])((?:(?!\1)[^\n])*avisar al administrador(?:(?!\1)[^\n])*)\1/gi)].map((m) => m[2]),
    );
  assert.ok(messages.length >= 8, `solo se encontraron ${messages.length} avisos`);
  for (const message of messages) assert.ok(inHelp(firstSentence(message)), `falta en la ayuda: ${firstSentence(message)}`);
});

// En la pantalla con error, el aviso es el título y el párrafo dice qué hacer.
test('la ayuda explica el aviso de la pantalla que no se pudo abrir con el mismo texto', () => {
  const source = fs.readFileSync(path.join(APP, 'src', 'renderer', 'js', 'views', 'screen-error.js'), 'utf8');
  const title = source.match(/h\('h1', \{\}, '([^']+)'\)/)[1];
  const paragraph = source.match(/h\('p', \{\}, '([^']+)'\)/)[1];
  const entry = HELP_PAGES.flatMap((page) => page.messages).find((text) => text.startsWith(`"${title}."`));
  assert.ok(entry, `falta en la ayuda: ${title}`);
  assert.ok(entry.includes(firstSentence(paragraph)), firstSentence(paragraph));
  for (const button of source.matchAll(/'btn[^']*'[^)]*\}, '([^']+)'\)/g)) assert.ok(entry.includes(button[1]), button[1]);
});
