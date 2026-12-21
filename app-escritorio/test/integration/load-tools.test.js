// Las herramientas de la prueba de carga de la Fase 13 siguen funcionando con la app de hoy, en tamaño chico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'herramientas', 'prueba-carga');
const run = (script, args) =>
  execFileSync(process.execPath, [path.join(TOOLS, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_STEP_SUMMARY: '' },
  });

test('generar.js arma la base con ventas de cada día y medir.js da la tabla con el criterio del plan', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-carga-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 'carga.db');
  assert.match(run('generar.js', ['--base', file, '--dias', '8', '--ventas-por-dia', '15']), /Listo: \d+ ventas/);

  const db = new Database(file, { readonly: true });
  try {
    // 8 días desde un lunes: el domingo no abre.
    assert.equal(db.prepare('SELECT count(*) FROM cash_sessions').pluck().get(), 7);
    assert.equal(db.prepare('SELECT count(*) FROM cash_closings').pluck().get(), 7);
    assert.ok(db.prepare('SELECT count(*) FROM sales').pluck().get() >= 7 * 12);
    assert.equal(db.prepare('SELECT count(*) FROM items').pluck().get(), 520);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }
  const before = fs.statSync(file).mtimeMs;
  const table = run('medir.js', ['--base', file, '--veces', '2']);
  assert.match(table, /\| Buscar producto \| [\d.,]+ ms \| 1,000 ms \| Pasa \|/);
  assert.match(table, /\| Reporte Ventas, un año \| [\d.,]+ ms \| 10,000 ms \| Pasa \|/);
  assert.equal(table.match(/^\| Reporte /gm).length, 19);
  // Mide sobre una copia: la base generada no cambia.
  assert.equal(fs.statSync(file).mtimeMs, before);
});
