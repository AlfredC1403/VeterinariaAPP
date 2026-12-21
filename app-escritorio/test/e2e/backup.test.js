import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate, readMigrations } from '../../src/main/db/migrate.js';
import { errorLog, launchApp, tempDataDir, waitForHash } from './helpers.js';

async function waitForFile(file) {
  for (let i = 0; i < 100 && !fs.existsSync(file); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  return fs.existsSync(file);
}

function count(file, sql) {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare(sql).pluck().get();
  } finally {
    db.close();
  }
}

test('al abrir la app aparece la copia diaria en la carpeta de copias y la app sigue respondiendo', async (t) => {
  const dataDir = tempDataDir(t);
  const copy = path.join(path.dirname(dataDir), 'copias-datos', 'copia-diaria.db');
  const { app, page } = await launchApp(dataDir);
  try {
    assert.ok(await waitForFile(copy), 'copia creada');
    await page.getByRole('button', { name: 'Ayuda' }).click();
    await waitForHash(page, '#/ayuda/inicio');
  } finally {
    await app.close();
  }
  assert.deepEqual(fs.readdirSync(path.dirname(copy)), ['copia-diaria.db']);
  assert.equal(count(copy, 'SELECT count(*) FROM schema_migrations'), readMigrations().length);
  assert.deepEqual(errorLog(dataDir), []);
});

test('antes de aplicar migraciones nuevas guarda una copia de la base como estaba', async (t) => {
  const dataDir = tempDataDir(t);
  const db = openDatabase(path.join(dataDir, 'veterinaria.db'));
  migrate(db, readMigrations().slice(0, 1));
  db.close();

  // Sin usuarios todavía, la app abre en la preparación de la computadora.
  const { app, page } = await launchApp(dataDir, { prepare: false });
  try {
    assert.equal(await page.locator('main h1').textContent(), 'Preparar esta computadora');
  } finally {
    await app.close();
  }
  const copy = path.join(path.dirname(dataDir), 'copias-datos', 'antes-de-actualizar.db');
  assert.equal(count(copy, 'SELECT count(*) FROM schema_migrations'), 1);
  assert.equal(count(path.join(dataDir, 'veterinaria.db'), 'SELECT count(*) FROM schema_migrations'), readMigrations().length);
});

test('cerrar el programa mientras se hace la copia diaria espera a que termine', async (t) => {
  const dataDir = tempDataDir(t);
  // Con unos 200 MB la copia dura lo bastante para cerrar mientras su temporal todavía existe.
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  db.exec('CREATE TABLE filler (data BLOB)');
  const insert = db.prepare('INSERT INTO filler VALUES (randomblob(1048576))');
  db.transaction(() => {
    for (let i = 0; i < 200; i += 1) insert.run();
  })();
  db.close();

  const copy = path.join(path.dirname(dataDir), 'copias-datos', 'copia-diaria.db');
  const { app } = await launchApp(dataDir, { user: null });
  for (let i = 0; i < 3000 && !fs.existsSync(`${copy}.tmp`); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(`${copy}.tmp`), 'copia en curso al cerrar');
  await app.close();
  assert.deepEqual(fs.readdirSync(path.dirname(copy)), ['copia-diaria.db']);
  assert.equal(count(copy, 'SELECT count(*) FROM filler'), 200);
  assert.deepEqual(errorLog(dataDir), []);
});
