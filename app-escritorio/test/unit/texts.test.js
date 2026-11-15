import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(js|cjs|html)$/.test(entry.name) ? [file] : [];
  });
}

// Decisión de Moises: los mensajes remiten al administrador, porque la ayuda no puede mencionar a soporte.
test('ningún texto de la app manda a soporte técnico', () => {
  for (const file of sourceFiles(SRC)) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /soporte técnico/i, path.relative(SRC, file));
  }
});
