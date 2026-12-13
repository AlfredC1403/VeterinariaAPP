import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate, migrationStatus, readMigrations } from '../../src/main/db/migrate.js';
import { getSettings, setTheme } from '../../src/main/settings.js';
import { createApi } from '../../src/main/api.js';
import { createSessions } from '../../src/main/auth/sessions.js';

const openByTest = new Map();

// Las bases de la prueba se cierran antes de borrar la carpeta: Windows no borra un archivo abierto.
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-db-'));
  t.after(() => {
    for (const db of openByTest.get(t) ?? []) if (db.open) db.close();
    openByTest.delete(t);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function openTemp(t, file) {
  const db = openDatabase(file);
  openByTest.set(t, [...(openByTest.get(t) ?? []), db]);
  return db;
}

function writeMigrations(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return readMigrations(dir);
}

test('abre la base en WAL con synchronous=FULL y llaves foráneas, creando la carpeta', (t) => {
  const file = path.join(tempDir(t), 'sub', 'carpeta', 'v.db');
  const db = openTemp(t, file);
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(db.pragma('synchronous', { simple: true }), 2);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.ok(fs.existsSync(file));
});

test('las migraciones del repositorio se aplican una vez y dejan la configuración de la sucursal', (t) => {
  const db = openTemp(t, path.join(tempDir(t), 'v.db'));
  const first = migrate(db);
  assert.ok(first.length >= 1);
  assert.deepEqual(migrate(db), []);
  assert.deepEqual(getSettings(db), { branchName: null, theme: null });
});

test('una migración que falla deshace todas las de la misma actualización y la siguiente vez se intenta de nuevo', (t) => {
  const dir = tempDir(t);
  const db = openTemp(t, path.join(dir, 'v.db'));
  migrate(db, writeMigrations(path.join(dir, 'm0'), { '001_a.sql': 'CREATE TABLE a (x INTEGER) STRICT; INSERT INTO a VALUES (7);' }));
  const bad = writeMigrations(path.join(dir, 'm'), {
    '001_a.sql': 'CREATE TABLE a (x INTEGER) STRICT; INSERT INTO a VALUES (7);',
    '002_b.sql': 'CREATE TABLE b (x INTEGER) STRICT; UPDATE a SET x = 8;',
    '003_c.sql': 'CREATE TABLE c (x INTEGER) STRICT; INSERT INTO no_existe VALUES (1);',
  });
  assert.throws(() => migrate(db, bad), /no_existe/);
  // Ni la 002, que sí funcionaba, quedó aplicada: la base es la de antes de actualizar.
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all();
  assert.deepEqual(tables, ['a', 'schema_migrations']);
  assert.deepEqual(db.prepare('SELECT version FROM schema_migrations').pluck().all(), [1]);
  assert.equal(db.prepare('SELECT x FROM a').pluck().get(), 7);

  fs.writeFileSync(path.join(dir, 'm', '003_c.sql'), 'CREATE TABLE c (x INTEGER) STRICT;');
  assert.deepEqual(migrate(db, readMigrations(path.join(dir, 'm'))), ['002_b.sql', '003_c.sql']);
  assert.equal(db.prepare('SELECT x FROM a').pluck().get(), 8);
});

test('no arranca si una migración aplicada cambió (RD-38) o si la base es de una versión más nueva', (t) => {
  const dir = tempDir(t);
  const db = openTemp(t, path.join(dir, 'v.db'));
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
  const db = openTemp(t, path.join(tempDir(t), 'v.db'));
  migrate(db);
  assert.deepEqual(setTheme(db, 'dark'), { branchName: null, theme: 'dark' });
  setTheme(db, 'light');
  assert.equal(db.prepare('SELECT change_count FROM branch_settings').pluck().get(), 2);
  assert.throws(() => setTheme(db, 'rosado'), TypeError);
  assert.throws(() => setTheme(db, undefined), TypeError);
  assert.throws(() => db.prepare("UPDATE branch_settings SET theme = 'rosado'").run(), /CHECK/);
  assert.throws(() => db.prepare("INSERT INTO branch_settings (id, updated_at) VALUES (2, 'x')").run(), /CHECK/);
});

test('la capa de datos solo responde a funciones conocidas y deja en el log lo que falla', (t) => {
  const db = openTemp(t, path.join(tempDir(t), 'v.db'));
  migrate(db);
  const logged = [];
  const api = createApi({ db, version: '0.1.0', logError: (entry) => logged.push(entry), sessions: createSessions({ db }) });
  assert.deepEqual(api.call('app.info'), { ok: true, value: { version: '0.1.0' } });
  assert.equal(api.call('settings.setTheme', { theme: 'dark' }).value.theme, 'dark');
  assert.equal(api.call('settings.get').value.theme, 'dark');
  for (const name of ['constructor', '__proto__', 'toString']) {
    assert.equal(api.call(name).ok, false, name);
  }
  const bad = api.call('settings.setTheme', { theme: 'rosado' }, { screen: '#/inicio' });
  assert.equal(bad.ok, false);
  assert.doesNotMatch(bad.message, /TypeError|Tema no válido/);
  assert.equal(logged.length, 4);
  assert.equal(logged[3].screen, '#/inicio');
  assert.match(logged[0].error.message, /Función desconocida/);
});

test('los errores de la pantalla llegan al log aunque vengan con datos raros', (t) => {
  const db = openTemp(t, path.join(tempDir(t), 'v.db'));
  migrate(db);
  const logged = [];
  const api = createApi({ db, version: '0.1.0', logError: (entry) => logged.push(entry), sessions: createSessions({ db }) });
  assert.deepEqual(api.call('errors.report', { screen: '#/inicio', message: 'x is undefined', stack: 'at main.js:1' }), {
    ok: true,
    value: null,
  });
  api.call('errors.report', { screen: 5, message: { a: 1 } });
  api.call('errors.report');
  assert.deepEqual(logged[0], {
    source: 'renderer',
    screen: '#/inicio',
    userId: null,
    error: { message: 'x is undefined', stack: 'at main.js:1' },
  });
  assert.deepEqual(logged[1], { source: 'renderer', screen: null, userId: null, error: { message: 'Error sin mensaje', stack: null } });
  assert.equal(logged[2].error.message, 'Error sin mensaje');
});

test('un archivo .sql mal nombrado detiene el arranque en vez de saltarse', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, '001_a.sql'), '');
  fs.writeFileSync(path.join(dir, '002_AddStock.sql'), '');
  assert.throws(() => readMigrations(dir), /Nombre de migración no válido: 002_AddStock\.sql/);
});

test('el estado de las migraciones dice cuántas tiene la base y cuáles faltan, sin crear nada', (t) => {
  const dir = tempDir(t);
  const db = openTemp(t, path.join(dir, 'v.db'));
  const migrations = writeMigrations(path.join(dir, 'm'), { '001_a.sql': 'CREATE TABLE a (x INTEGER) STRICT;', '002_b.sql': 'SELECT 1;' });
  assert.deepEqual(migrationStatus(db, migrations), { applied: 0, pending: ['001_a.sql', '002_b.sql'] });
  assert.equal(db.prepare("SELECT count(*) FROM sqlite_master WHERE name = 'schema_migrations'").pluck().get(), 0);
  migrate(db, migrations.slice(0, 1));
  assert.deepEqual(migrationStatus(db, migrations), { applied: 1, pending: ['002_b.sql'] });
});
