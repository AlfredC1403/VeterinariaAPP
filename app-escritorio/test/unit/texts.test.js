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

// Decisión de Moises: la app remite al administrador, nunca a soporte.
test('ningún texto de la app ni de sus documentos menciona soporte', () => {
  for (const file of files) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /soporte/i, path.relative(APP, file));
});

test('cada aviso que manda avisar al administrador está en la ayuda (RD-11)', () => {
  const help = JSON.stringify(HELP_PAGES);
  const messages = files
    .filter((file) => file.endsWith('.js') && !file.endsWith('pages.js'))
    .flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/'([^'\n]*avisar al administrador[^'\n]*)'/gi)].map((m) => m[1]));
  assert.ok(messages.length >= 8, `solo se encontraron ${messages.length} avisos`);
  for (const message of messages) {
    const firstSentence = message.slice(0, message.indexOf('.') + 1);
    assert.ok(help.includes(firstSentence), `falta en la ayuda: ${firstSentence}`);
  }
});
