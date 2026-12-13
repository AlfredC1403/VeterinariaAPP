import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate, readMigrations } from '../../src/main/db/migrate.js';
import { PRE_UPDATE_FILE } from '../../src/main/backup.js';
import { exitAfterUpdate, isUpdateRun, runUpdate, UPDATE_EXIT, UPDATE_FLAG } from '../../src/main/update.js';

const ALL = readMigrations();

// Lo que la prueba abre se cierra antes de borrar la carpeta: en Windows no se borra un archivo abierto.
function setup(t, { applied = ALL } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-actualizar-'));
  const file = path.join(root, 'datos', 'veterinaria.db');
  const errors = [];
  const open = [];
  t.after(() => {
    for (const db of open) if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  if (applied) {
    const db = openDatabase(file);
    migrate(db, applied);
    db.close();
  }
  const keep = (db) => (open.push(db), db);
  return { root, file, dir: path.join(root, 'copias'), errors, logError: (entry) => errors.push(entry), keep };
}

function versions(file) {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare('SELECT version FROM schema_migrations ORDER BY version').pluck().all();
  } finally {
    db.close();
  }
}

const passCheck = async () => null;

test('reconoce la opción que usa el instalador', () => {
  assert.equal(isUpdateRun(['programa.exe', UPDATE_FLAG]), true);
  assert.equal(isUpdateRun(['programa.exe']), false);
});

test('aplica las migraciones nuevas y deja la copia de antes de actualizar con la base anterior', async (t) => {
  const { file, dir, errors, logError } = setup(t, { applied: ALL.slice(0, ALL.length - 1) });
  const code = await runUpdate({ file, backupDir: dir, migrations: ALL, logError, check: passCheck });
  assert.equal(code, UPDATE_EXIT.ok);
  assert.deepEqual(errors, []);
  assert.equal(versions(file).length, ALL.length);
  assert.equal(versions(path.join(dir, PRE_UPDATE_FILE)).length, ALL.length - 1);
});

test('hace la copia aunque la versión nueva no traiga cambios a la base', async (t) => {
  const { file, dir, logError } = setup(t);
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: ALL, logError, check: passCheck }), UPDATE_EXIT.ok);
  assert.ok(fs.existsSync(path.join(dir, PRE_UPDATE_FILE)));
});

test('en una instalación nueva no crea la base ni la copia', async (t) => {
  const { file, dir, logError } = setup(t, { applied: null });
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: ALL, logError }), UPDATE_EXIT.ok);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(dir), false);
});

test('una base sin migraciones no necesita copia', async (t) => {
  const { file, dir, logError } = setup(t, { applied: null });
  openDatabase(file).close();
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: ALL, logError, check: passCheck }), UPDATE_EXIT.ok);
  assert.equal(fs.existsSync(path.join(dir, PRE_UPDATE_FILE)), false);
});

test('si la copia falla no cambia la base y avisa con su propio código', async (t) => {
  const { file, dir, errors, logError } = setup(t, { applied: ALL.slice(0, ALL.length - 1) });
  const check = async () => 'integrity_check: página dañada';
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: ALL, logError, check }), UPDATE_EXIT.backup);
  assert.equal(versions(file).length, ALL.length - 1);
  assert.equal(errors[0].screen, 'actualización: copia antes de actualizar');
});

test('si una migración falla la base queda como antes y la copia queda hecha', async (t) => {
  const { file, dir, errors, logError, keep } = setup(t, { applied: ALL.slice(0, ALL.length - 1) });
  const broken = [...ALL.slice(0, ALL.length - 1), { ...ALL.at(-1), sql: 'CREATE TABLE z (a); SELECT * FROM tabla_que_no_existe;' }];
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: broken, logError, check: passCheck }), UPDATE_EXIT.migrate);
  assert.equal(versions(file).length, ALL.length - 1);
  const db = keep(new Database(file, { readonly: true }));
  assert.equal(db.prepare("SELECT count(*) FROM sqlite_master WHERE name = 'z'").pluck().get(), 0);
  assert.ok(fs.existsSync(path.join(dir, PRE_UPDATE_FILE)));
  assert.equal(errors[0].screen, 'actualización: cambios a la base');
});

test('una base que no se puede abrir devuelve su propio código', async (t) => {
  const { file, dir, errors, logError } = setup(t, { applied: null });
  fs.mkdirSync(file, { recursive: true });
  assert.equal(await runUpdate({ file, backupDir: dir, migrations: ALL, logError }), UPDATE_EXIT.open);
  assert.equal(errors[0].screen, 'actualización: abrir la base');
});

test('el modo actualizar siempre termina, también si algo falla fuera de lo previsto', async () => {
  const exits = [];
  const errors = [];
  await exitAfterUpdate({ run: async () => UPDATE_EXIT.migrate, exit: (code) => exits.push(code), logError: (e) => errors.push(e) });
  await exitAfterUpdate({
    run: async () => {
      throw new Error('falla inesperada');
    },
    exit: (code) => exits.push(code),
    logError: (e) => errors.push(e),
  });
  assert.deepEqual(exits, [UPDATE_EXIT.migrate, UPDATE_EXIT.unexpected]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error.message, 'falla inesperada');
});
