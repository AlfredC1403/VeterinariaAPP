// Las herramientas de la prueba de carga de la Fase 13 siguen funcionando con la app de hoy, en tamaño chico.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { REPORTS } from '../../src/renderer/js/shared/reports.js';

const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'herramientas', 'prueba-carga');
const run = (script, args) => {
  const result = spawnSync(process.execPath, [path.join(TOOLS, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_STEP_SUMMARY: '', VETCASTRO_DETALLE: '' },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-carga-prueba-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

test('generar.js arma la base con todas las operaciones y medir.js da la tabla con el criterio del plan', (t) => {
  const file = path.join(tempDir(t), 'carga.db');
  const generated = run('generar.js', ['--base', file, '--dias', '15', '--ventas-por-dia', '20']);
  assert.equal(generated.code, 0, generated.err);
  assert.match(generated.out, /Listo: \d+ ventas/);

  const db = new Database(file, { readonly: true });
  try {
    const count = (table, where = '1') => db.prepare(`SELECT count(*) FROM ${table} WHERE ${where}`).pluck().get();
    // 15 días desde un lunes: los dos domingos no abren.
    assert.equal(count('cash_sessions'), 13);
    assert.equal(count('cash_closings'), 13);
    assert.ok(count('sales') >= 13 * 16);
    assert.equal(count('items'), 520);
    for (const table of ['sale_voids', 'sale_returns', 'credit_payments', 'cash_withdrawals']) assert.ok(count(table) > 0, table);
    assert.ok(count('inventory_operations', "kind = 'adjustment'") > 0);
    assert.notEqual(db.prepare('SELECT min_quantity_milli FROM branch_settings').pluck().get(), null);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }

  const before = fs.statSync(file).mtimeMs;
  const small = run('medir.js', ['--base', file, '--veces', '2']);
  assert.equal(small.code, 2);
  assert.match(small.err, /el plan pide al menos 300,000 ventas/);

  const measured = run('medir.js', ['--base', file, '--veces', '2', '--base-chica']);
  assert.equal(measured.code, 0, measured.err);
  assert.match(measured.out, /\| Buscar producto \| [\d.,]+ ms \| [\d.,]+ ms \| 1,000 ms \| Pasa \|/);
  assert.match(measured.out, /^Copia escrita al disco en [\d.,]+ ms$/m);
  const toMs = (text) => Number(text.replace(/,/g, ''));
  for (const [, worst, median] of measured.out.matchAll(/^\| [^|]+ \| ([\d.,]+) ms \| ([\d.,]+) ms \|/gm))
    assert.ok(toMs(median) <= toMs(worst), `mediana ${median} mayor que el peor tiempo ${worst}`);
  assert.match(measured.out, /\| Reporte Ventas, un año \| [\d.,]+ ms \| [\d.,]+ ms \| 10,000 ms \| Pasa \|/);
  const reportRows = REPORTS.reduce((n, r) => n + (r.periodic ? 2 : 1), 0);
  assert.equal(measured.out.match(/^\| Reporte /gm).length, reportRows);
  assert.equal(measured.out.match(/^\| Excel .* \| Pasa \|$/gm).length, REPORTS.length);
  // Mide sobre una copia: la base generada no cambia.
  assert.equal(fs.statSync(file).mtimeMs, before);
});

test('las herramientas rechazan opciones equivocadas con el uso y sin traza', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'nueva.db');
  for (const args of [
    ['--dias', '0'],
    ['--dias', 'abc'],
    ['--dias', '2.5'],
    ['--ventas-por-dia', '0'],
    ['--dias', '-5'],
    ['--otra', '1'],
  ]) {
    const result = run('generar.js', ['--base', file, ...args]);
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.err, /Uso: node herramientas\/prueba-carga\/generar\.js/);
    assert.doesNotMatch(result.err, /\n\s+at /);
    assert.equal(fs.existsSync(file), false);
  }
  const empty = path.join(dir, 'vacia.db');
  fs.writeFileSync(empty, '');
  for (const args of [['--veces', '0'], ['--veces', 'abc'], ['--otra']]) {
    const result = run('medir.js', ['--base', empty, ...args]);
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.err, /Uso: node herramientas\/prueba-carga\/medir\.js/);
  }
});

test('medir.js sale con 2, sin traza, y borra la copia si falla a mitad', (t) => {
  const dir = tempDir(t);
  const empty = path.join(dir, 'vacia.db');
  fs.writeFileSync(empty, '');
  const copies = () => fs.readdirSync(os.tmpdir()).filter((name) => /^vetcastro-carga-(?!prueba-)/.test(name)).length;
  const before = copies();
  const result = run('medir.js', ['--base', empty, '--base-chica']);
  assert.equal(result.code, 2);
  assert.match(result.err, /^No se pudo terminar: /);
  assert.doesNotMatch(result.err, /\n\s+at /);
  assert.equal(copies(), before);
});
