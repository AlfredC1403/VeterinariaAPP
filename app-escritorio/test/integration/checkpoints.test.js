import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/main/db/database.js';
import { AUTOCHECKPOINT_PAGES, startBackgroundCheckpoints } from '../../src/main/db/checkpoints.js';

// Unas 1500 páginas de 4 KB en el WAL: pasa el límite del checkpoint automático.
const ROWS = 1500;

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-checkpoint-'));
  const file = path.join(dir, 'base.db');
  const db = openDatabase(file);
  db.exec('CREATE TABLE filler (id INTEGER PRIMARY KEY, data BLOB)');
  db.pragma('wal_checkpoint(TRUNCATE)');
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file, db };
}

function write(db, count) {
  const insert = db.prepare('INSERT INTO filler (data) VALUES (randomblob(4000))');
  // Una transacción por fila, como una venta: el checkpoint automático corre al confirmar.
  for (let i = 0; i < count; i++) db.transaction(() => insert.run())();
}

// Filas que ya están en el archivo principal, sin contar lo que sigue en el WAL.
function rowsInMainFile(dir, file) {
  const copy = path.join(dir, `principal-${Date.now()}.db`);
  fs.copyFileSync(file, copy);
  const reader = new Database(copy, { readonly: true });
  try {
    return reader.prepare('SELECT count(*) FROM filler').pluck().get();
  } finally {
    reader.close();
    fs.rmSync(copy, { force: true });
  }
}

test('sin el hilo, una escritura que pasa las 1000 páginas hace el checkpoint ella misma', (t) => {
  const { dir, file, db } = setup(t);
  write(db, ROWS);
  assert.ok(rowsInMainFile(dir, file) > 0);
});

test('con el hilo, ninguna escritura hace el checkpoint', async (t) => {
  const { dir, file, db } = setup(t);
  const checkpoints = startBackgroundCheckpoints({ db, file, intervalMs: 3_600_000 });
  write(db, ROWS);
  assert.equal(rowsInMainFile(dir, file), 0);
  await checkpoints.stop();
  assert.equal(db.pragma('wal_autocheckpoint', { simple: true }), AUTOCHECKPOINT_PAGES);
});

test('el hilo pasa el WAL al archivo principal y la base sigue igual', async (t) => {
  const { dir, file, db } = setup(t);
  const logged = [];
  const checkpoints = startBackgroundCheckpoints({ db, file, intervalMs: 50, logError: (e) => logged.push(e) });
  write(db, ROWS);
  const deadline = Date.now() + 10_000;
  while (rowsInMainFile(dir, file) < ROWS && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.equal(rowsInMainFile(dir, file), ROWS);
  await checkpoints.stop();
  write(db, 1);
  assert.equal(db.prepare('SELECT count(*) FROM filler').pluck().get(), ROWS + 1);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(logged, []);
});
