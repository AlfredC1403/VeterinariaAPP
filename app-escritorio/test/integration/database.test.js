import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate, readMigrations } from '../../src/main/db/migrate.js';
import { getSettings, setTheme } from '../../src/main/settings.js';
import { createApi } from '../../src/main/api.js';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-db-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeMigrations(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return readMigrations(dir);
}

test('abre la base en WAL con synchronous=FULL y llaves foráneas, creando la carpeta', (t) => {
  const file = path.join(tempDir(t), 'sub', 'carpeta', 'v.db');
  const db = openDatabase(file);
  t.after(() => db.close());
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(db.pragma('synchronous', { simple: true }), 2);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.ok(fs.existsSync(file));
});

test('las migraciones del repositorio se aplican una vez y dejan la configuración de la sucursal', (t) => {
  const db = openDatabase(path.join(tempDir(t), 'v.db'));
  t.after(() => db.close());
  const first = migrate(db);
  assert.ok(first.length >= 1);
  assert.deepEqual(migrate(db), []);
  assert.deepEqual(getSettings(db), { branchName: null, theme: null });
});

test('una migración que falla no deja nada a medias y la siguiente vez se intenta de nuevo', (t) => {
  const dir = tempDir(t);
  const db = openDatabase(path.join(dir, 'v.db'));
  t.after(() => db.close());
  const bad = writeMigrations(path.join(dir, 'm'), {
    '001_a.sql': 'CREATE TABLE a (x INTEGER) STRICT;',
    '002_b.sql': 'CREATE TABLE b (x INTEGER) STRICT; INSERT INTO no_existe VALUES (1);',
  });
  assert.throws(() => migrate(db, bad), /no_existe/);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all();
  assert.deepEqual(tables, ['a', 'schema_migrations']);
  assert.deepEqual(db.prepare('SELECT version FROM schema_migrations').pluck().all(), [1]);

  fs.writeFileSync(path.join(dir, 'm', '002_b.sql'), 'CREATE TABLE b (x INTEGER) STRICT;');
  assert.deepEqual(migrate(db, readMigrations(path.join(dir, 'm'))), ['002_b.sql']);
});

test('no arranca si una migración aplicada cambió (RD-38) o si la base es de una versión más nueva', (t) => {
  const dir = tempDir(t);
  const db = openDatabase(path.join(dir, 'v.db'));
  t.after(() => db.close());
  migrate(db, writeMigrations(path.join(dir, 'm1'), { '001_a.sql': 'CREATE TABLE a (x INTEGER)\nSTRICT;' }));
  assert.throws(
    () => migrate(db, writeMigrations(path.join(dir, 'm2'), { '001_a.sql': 'CREATE TABLE a (x INTEGER, y INTEGER) STRICT;' })),
    /cambió después de aplicarse/,
  );
  // Un cambio solo de fin de línea (Windows) no cuenta como cambio.
  assert.deepEqual(migrate(db, writeMigrations(path.join(dir, 'm3'), { '001_a.sql': 'CREATE TABLE a (x INTEGER)\r\nSTRICT;' })), []);
  db.prepare("INSERT INTO schema_migrations VALUES (5, '005_x.sql', 'x', 'hoy')").run();
  assert.throws(() => migrate(db, readMigrations(path.join(dir, 'm1'))), /más nueva que este programa/);
});

test('los archivos de migración van numerados sin huecos', (t) => {
  const dir = tempDir(t);
  assert.throws(() => writeMigrations(dir, { '001_a.sql': '', '003_c.sql': '' }), /fuera de orden/);
  fs.writeFileSync(path.join(dir, 'LEEME.txt'), 'no es migración');
  fs.rmSync(path.join(dir, '003_c.sql'));
  assert.deepEqual(
    readMigrations(dir).map((m) => m.name),
    ['001_a.sql'],
  );
});

test('el tema se guarda, cuenta el cambio y rechaza valores que no existen', (t) => {
  const db = openDatabase(path.join(tempDir(t), 'v.db'));
  t.after(() => db.close());
  migrate(db);
  assert.deepEqual(setTheme(db, 'dark'), { branchName: null, theme: 'dark' });
  setTheme(db, 'light');
  assert.equal(db.prepare('SELECT change_count FROM branch_settings').pluck().get(), 2);
  assert.throws(() => setTheme(db, 'rosado'), TypeError);
  assert.throws(() => setTheme(db, undefined), TypeError);
  assert.throws(() => db.prepare("UPDATE branch_settings SET theme = 'rosado'").run(), /CHECK/);
  assert.throws(() => db.prepare("INSERT INTO branch_settings (id, updated_at) VALUES (2, 'x')").run(), /CHECK/);
});

test('la capa de datos solo responde a funciones conocidas', (t) => {
  const db = openDatabase(path.join(tempDir(t), 'v.db'));
  t.after(() => db.close());
  migrate(db);
  const api = createApi({ db, version: '0.1.0' });
  assert.deepEqual(api.call('app.info'), { version: '0.1.0' });
  assert.deepEqual(api.call('settings.setTheme', { theme: 'dark' }).theme, 'dark');
  assert.equal(api.call('settings.get').theme, 'dark');
  assert.throws(() => api.call('constructor'), /Función desconocida/);
  assert.throws(() => api.call('__proto__'), /Función desconocida/);
  assert.throws(() => api.call('settings.setTheme'), TypeError);
});
