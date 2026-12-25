import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/main/db/database.js';
import { startBackgroundCheckpoints } from '../../src/main/db/checkpoints.js';

// Unas 1500 páginas de 4 KB en el WAL: pasa el límite del checkpoint automático.
const ROWS = 1500;

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-checkpoint-'));
  const file = path.join(dir, 'base.db');
  const db = openDatabase(file);
  db.exec('CREATE TABLE filler (id INTEGER PRIMARY KEY, data BLOB)');
  db.pragma('wal_checkpoint(TRUNCATE)');
  const env = { dir, file, db, checkpoints: null };
  env.start = (options) => (env.checkpoints = startBackgroundCheckpoints({ db, file, ...options }));
  t.after(async () => {
    // Si una comprobación falla antes de detener el hilo, se detiene aquí; si no, el proceso de pruebas no termina.
    await env.checkpoints?.stop();
    if (db.open) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return env;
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
  const { dir, file, db, start } = setup(t);
  const previous = db.pragma('wal_autocheckpoint', { simple: true });
  const checkpoints = start({ intervalMs: 3_600_000 });
  write(db, ROWS);
  assert.equal(rowsInMainFile(dir, file), 0);
  await checkpoints.stop();
  assert.equal(db.pragma('wal_autocheckpoint', { simple: true }), previous);
});

test('el hilo pasa el WAL al archivo principal y la base sigue igual', async (t) => {
  const { dir, file, db, start } = setup(t);
  const logged = [];
  const checkpoints = start({ intervalMs: 50, logError: (e) => logged.push(e) });
  write(db, ROWS);
  // La copia hecha mientras el hilo escribe puede salir a medias: solo sirve para esperar. La cuenta final va sin el hilo.
  const passed = () => {
    try {
      return rowsInMainFile(dir, file) === ROWS;
    } catch {
      return false;
    }
  };
  const deadline = Date.now() + 10_000;
  while (!passed() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  await checkpoints.stop();
  assert.equal(rowsInMainFile(dir, file), ROWS);
  write(db, 1);
  assert.equal(db.prepare('SELECT count(*) FROM filler').pluck().get(), ROWS + 1);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(logged, []);
});
