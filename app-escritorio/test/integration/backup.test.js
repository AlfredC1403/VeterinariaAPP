import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate, readMigrations } from '../../src/main/db/migrate.js';
import { helpPage } from '../../src/renderer/js/help/pages.js';
import {
  DAILY_FILE,
  DamagedCopyError,
  PRE_UPDATE_DAMAGED_MESSAGE,
  PRE_UPDATE_FILE,
  PRE_UPDATE_WRITE_MESSAGE,
  backupBeforeMigrating,
  preUpdateFailure,
  renameWithRetry,
  checkCopy,
  checkCopyInWorker,
  createDailyBackup,
  hasCopyFromToday,
  scheduleDailyBackups,
  writeCheckedCopy,
} from '../../src/main/backup.js';

// 23:59 y 00:01 en Honduras (UTC-6): días locales distintos.
const DAY_1 = new Date('2026-11-15T05:59:00Z');
const DAY_2 = new Date('2026-11-15T06:01:00Z');

// La base se cierra antes de borrar la carpeta: Windows no borra un archivo abierto.
function setup(t, { migrations } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-copia-'));
  const db = openDatabase(path.join(root, 'datos', 'veterinaria.db'));
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  migrate(db, migrations);
  db.exec('CREATE TABLE filler (id INTEGER PRIMARY KEY, text TEXT NOT NULL) STRICT');
  addRows(db, 2000);
  return { root, db, dir: path.join(root, 'copias') };
}

function addRows(db, count) {
  const insert = db.prepare('INSERT INTO filler (text) VALUES (?)');
  db.transaction(() => {
    for (let i = 0; i < count; i += 1) insert.run(`fila ${i} ${'x'.repeat(200)}`);
  })();
}

function rowsIn(file) {
  const copy = new Database(file, { readonly: true });
  try {
    return copy.prepare('SELECT count(*) FROM filler').pluck().get();
  } finally {
    copy.close();
  }
}

function truncateHalf(file) {
  fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
}

function migrationCount(db) {
  return db.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
}

test('la copia diaria queda completa y comprobada, sin temporales ni archivos -wal o -shm', async (t) => {
  const { db, dir } = setup(t);
  assert.equal(await createDailyBackup({ db, dir, now: DAY_1 }), true);
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  const file = path.join(dir, DAILY_FILE);
  assert.equal(rowsIn(file), 2000);
  assert.equal(checkCopy(file, migrationCount(db)), null);
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  assert.equal(fs.statSync(file).mtime.getTime(), DAY_1.getTime());
});

test('no copia dos veces el mismo día local, aunque en UTC ya sea otro día', async (t) => {
  const { db, dir } = setup(t);
  // 17:30 y 18:30 en Honduras del mismo día; en UTC son el 15 y el 16.
  assert.equal(await createDailyBackup({ db, dir, now: new Date('2026-11-15T23:30:00Z') }), true);
  addRows(db, 10);
  assert.equal(await createDailyBackup({ db, dir, now: new Date('2026-11-16T00:30:00Z') }), false);
  assert.equal(rowsIn(path.join(dir, DAILY_FILE)), 2000);
});

test('al cambiar el día local hace otra copia que reemplaza a la anterior', async (t) => {
  const { db, dir } = setup(t);
  assert.equal(await createDailyBackup({ db, dir, now: DAY_1 }), true);
  addRows(db, 5);
  assert.equal(await createDailyBackup({ db, dir, now: DAY_2 }), true);
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  assert.equal(rowsIn(path.join(dir, DAILY_FILE)), 2005);
});

test('una copia nueva corrupta se descarta y la anterior no se pierde', async (t) => {
  const { db, dir } = setup(t);
  await createDailyBackup({ db, dir, now: DAY_1 });
  addRows(db, 5);
  const corruptThenCheck = (file, expected) => {
    truncateHalf(file);
    return checkCopy(file, expected);
  };
  await assert.rejects(createDailyBackup({ db, dir, now: DAY_2, check: corruptThenCheck }), /no pasó la comprobación/);
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  const file = path.join(dir, DAILY_FILE);
  assert.equal(rowsIn(file), 2000);
  assert.equal(checkCopy(file, migrationCount(db)), null);
  // La revisión de la hora siguiente vuelve a intentarlo.
  assert.equal(hasCopyFromToday(file, DAY_2), false);
});

test('la comprobación rechaza una copia truncada, con basura, sin archivo o con otras migraciones', async (t) => {
  const { db, root } = setup(t);
  const good = path.join(root, 'buena.db');
  await db.backup(good);
  const expected = migrationCount(db);
  assert.equal(checkCopy(good, expected), null);
  assert.match(checkCopy(good, expected + 1), /migraciones/);

  const truncated = path.join(root, 'truncada.db');
  fs.copyFileSync(good, truncated);
  truncateHalf(truncated);
  assert.ok(checkCopy(truncated, expected));

  const garbage = path.join(root, 'basura.db');
  fs.copyFileSync(good, garbage);
  const fd = fs.openSync(garbage, 'r+');
  fs.writeSync(fd, Buffer.alloc(8192, 0x41), 0, 8192, 4096 * 20);
  fs.closeSync(fd);
  assert.ok(checkCopy(garbage, expected));

  assert.ok(checkCopy(path.join(root, 'no-existe.db'), expected));
});

test('la comprobación en otro hilo da el mismo resultado', async (t) => {
  const { db, root } = setup(t);
  const file = path.join(root, 'copia.db');
  await db.backup(file);
  const expected = migrationCount(db);
  assert.equal(await checkCopyInWorker(file, expected), null);
  truncateHalf(file);
  assert.ok(await checkCopyInWorker(file, expected));
});

test('si la carpeta de copias no se puede escribir, falla sin tocar la base', async (t) => {
  const { db, root } = setup(t);
  const dir = path.join(root, 'ocupado');
  fs.writeFileSync(dir, 'un archivo donde iría la carpeta');
  await assert.rejects(createDailyBackup({ db, dir, now: DAY_1 }));
  assert.equal(fs.readFileSync(dir, 'utf8'), 'un archivo donde iría la carpeta');
  assert.equal(db.prepare('SELECT count(*) FROM filler').pluck().get(), 2000);
});

test('un temporal que quedó de un corte se reemplaza en la siguiente copia', async (t) => {
  const { db, dir } = setup(t);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `${DAILY_FILE}.tmp`);
  fs.writeFileSync(temp, 'copia a medias');
  fs.writeFileSync(`${temp}-wal`, 'x');
  await writeCheckedCopy({ db, file: path.join(dir, DAILY_FILE), now: DAY_1 });
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
});

test('copia antes de migrar solo cuando la base ya tenía migraciones y hay pendientes', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-migrar-'));
  const migrationsDir = path.join(root, 'm');
  fs.mkdirSync(migrationsDir);
  fs.writeFileSync(path.join(migrationsDir, '001_a.sql'), 'CREATE TABLE a (x INTEGER) STRICT;');
  const db = openDatabase(path.join(root, 'datos', 'veterinaria.db'));
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dir = path.join(root, 'copias');
  const file = path.join(dir, PRE_UPDATE_FILE);

  // Base recién creada: no hay nada que proteger.
  assert.equal(await backupBeforeMigrating({ db, dir, migrations: readMigrations(migrationsDir) }), false);
  migrate(db, readMigrations(migrationsDir));
  // Sin migraciones pendientes no copia.
  assert.equal(await backupBeforeMigrating({ db, dir, migrations: readMigrations(migrationsDir) }), false);
  assert.equal(fs.existsSync(dir), false);

  db.prepare('INSERT INTO a VALUES (1)').run();
  fs.writeFileSync(path.join(migrationsDir, '002_b.sql'), 'CREATE TABLE b (x INTEGER) STRICT;');
  const migrations = readMigrations(migrationsDir);
  assert.equal(await backupBeforeMigrating({ db, dir, migrations }), true);
  migrate(db, migrations);
  assert.deepEqual(fs.readdirSync(dir), [PRE_UPDATE_FILE]);
  const copy = new Database(file, { readonly: true });
  try {
    assert.equal(copy.prepare('SELECT count(*) FROM schema_migrations').pluck().get(), 1);
    assert.equal(copy.prepare('SELECT x FROM a').pluck().get(), 1);
  } finally {
    copy.close();
  }

  // La siguiente actualización reemplaza esa copia.
  fs.writeFileSync(path.join(migrationsDir, '003_c.sql'), 'CREATE TABLE c (x INTEGER) STRICT;');
  assert.equal(await backupBeforeMigrating({ db, dir, migrations: readMigrations(migrationsDir) }), true);
  assert.deepEqual(fs.readdirSync(dir), [PRE_UPDATE_FILE]);
  assert.equal(checkCopy(file, 2), null);
});

test('la copia programada corre al arrancar, no se repite y un fallo va al log sin detener nada', async (t) => {
  const { db, dir } = setup(t);
  const logged = [];
  let now = DAY_1;
  let check = (file, expected) => checkCopy(file, expected);
  const schedule = scheduleDailyBackups({
    db,
    dir,
    logError: (entry) => logged.push(entry),
    now: () => now,
    check: (file, expected) => check(file, expected),
  });
  try {
    for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, DAILY_FILE)); i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(rowsIn(path.join(dir, DAILY_FILE)), 2000);
    assert.equal(await schedule.run(), false);

    // Dos pedidos a la vez hacen una sola copia.
    now = DAY_2;
    const first = schedule.run();
    assert.equal(schedule.run(), first);
    assert.equal(await first, true);

    now = new Date('2026-11-16T06:01:00Z');
    addRows(db, 3);
    check = (file, expected) => {
      truncateHalf(file);
      return checkCopy(file, expected);
    };
    assert.equal(await schedule.run(), false);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].source, 'main');
    assert.equal(logged[0].screen, 'copia diaria');
    assert.match(logged[0].error.message, /no pasó la comprobación/);
    assert.equal(rowsIn(path.join(dir, DAILY_FILE)), 2000);

    await schedule.stop();
    check = (file, expected) => checkCopy(file, expected);
    assert.equal(await schedule.run(), false);
    assert.equal(logged.length, 1);
  } finally {
    await schedule.stop();
  }
});

test('la copia programada vuelve a revisar el día con el intervalo', async (t) => {
  const { db, dir } = setup(t);
  let now = DAY_1;
  const schedule = scheduleDailyBackups({ db, dir, logError: assert.fail, now: () => now, intervalMs: 30, check: checkCopy });
  try {
    const file = path.join(dir, DAILY_FILE);
    for (let i = 0; i < 100 && !fs.existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 20));
    now = DAY_2;
    for (let i = 0; i < 100 && !hasCopyFromToday(file, DAY_2); i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hasCopyFromToday(file, DAY_2), true);
  } finally {
    await schedule.stop();
  }
});

test('cerrar la app en medio de una copia no deja temporales ni anota un error', async (t) => {
  const { db, dir } = setup(t);
  const logged = [];
  const schedule = scheduleDailyBackups({ db, dir, logError: (entry) => logged.push(entry), now: () => DAY_1, check: checkCopy });
  const running = schedule.run();
  const stopped = schedule.stop();
  db.close();
  assert.equal(await running, false);
  assert.equal(await stopped, false);
  assert.deepEqual(logged, []);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], []);
});

test('el mismo error de la copia diaria se anota una vez por día y otra vez después de una copia buena', async (t) => {
  const { db, root } = setup(t);
  const dir = path.join(root, 'ocupado');
  fs.writeFileSync(dir, 'un archivo donde iría la carpeta');
  const logged = [];
  let now = new Date('2026-11-15T14:00:00Z');
  const schedule = scheduleDailyBackups({ db, dir, logError: (entry) => logged.push(entry), now: () => now, check: checkCopy });
  try {
    await schedule.run();
    now = new Date('2026-11-15T15:00:00Z');
    await schedule.run();
    now = new Date('2026-11-15T16:00:00Z');
    await schedule.run();
    assert.equal(logged.length, 1);
    now = new Date('2026-11-16T14:00:00Z');
    await schedule.run();
    assert.equal(logged.length, 2);

    fs.rmSync(dir);
    assert.equal(await schedule.run(), true);
    fs.rmSync(dir, { recursive: true });
    fs.writeFileSync(dir, 'otra vez bloqueada');
    now = new Date('2026-11-17T14:00:00Z');
    await schedule.run();
    now = new Date('2026-11-17T15:00:00Z');
    await schedule.run();
    assert.equal(logged.length, 3);
  } finally {
    await schedule.stop();
  }
});

test('antes del cambio de nombre borra los -wal, -shm y -journal que quedaron de la copia anterior', async (t) => {
  const { db, dir } = setup(t);
  const file = path.join(dir, DAILY_FILE);
  await createDailyBackup({ db, dir, now: DAY_1 });
  for (const suffix of ['-wal', '-shm', '-journal']) fs.writeFileSync(`${file}${suffix}`, 'sobrante');
  addRows(db, 1);
  await createDailyBackup({ db, dir, now: DAY_2 });
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  assert.equal(rowsIn(file), 2001);
});

test('en Windows el cambio de nombre se reintenta si el archivo está ocupado, y en otros casos no', async () => {
  const busy = (times, code = 'EBUSY') => {
    let calls = 0;
    const rename = () => {
      calls += 1;
      if (calls <= times) throw Object.assign(new Error(code), { code });
    };
    return { rename, calls: () => calls };
  };
  const ok = busy(2);
  await renameWithRetry('a', 'b', { rename: ok.rename, platform: 'win32', waitMs: 1 });
  assert.equal(ok.calls(), 3);

  const always = busy(5, 'EPERM');
  await assert.rejects(renameWithRetry('a', 'b', { rename: always.rename, platform: 'win32', waitMs: 1 }), /EPERM/);
  assert.equal(always.calls(), 3);

  const linux = busy(1);
  await assert.rejects(renameWithRetry('a', 'b', { rename: linux.rename, platform: 'linux', waitMs: 1 }), /EBUSY/);
  assert.equal(linux.calls(), 1);

  const other = busy(1, 'ENOENT');
  await assert.rejects(renameWithRetry('a', 'b', { rename: other.rename, platform: 'win32', waitMs: 1 }), /ENOENT/);
  assert.equal(other.calls(), 1);
});

test('una copia que sigue ocupada en Windows no reemplaza a la anterior ni deja temporales', async (t) => {
  const { db, dir } = setup(t);
  await createDailyBackup({ db, dir, now: DAY_1 });
  const rename = () => {
    throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
  };
  await assert.rejects(writeCheckedCopy({ db, file: path.join(dir, DAILY_FILE), now: DAY_2, check: checkCopy, rename }), /EBUSY/);
  assert.deepEqual(fs.readdirSync(dir), [DAILY_FILE]);
  assert.equal(hasCopyFromToday(path.join(dir, DAILY_FILE), DAY_1), true);
});

test('el aviso de la copia antes de actualizar distingue una copia dañada de una que no se pudo escribir', async (t) => {
  const { db, root } = setup(t, { migrations: readMigrations().slice(0, 1) });
  const migrations = readMigrations();
  const corrupt = (file, expected) => {
    truncateHalf(file);
    return checkCopy(file, expected);
  };
  const damaged = await backupBeforeMigrating({ db, dir: path.join(root, 'copias'), migrations, check: corrupt }).catch((e) => e);
  assert.ok(damaged instanceof DamagedCopyError);
  assert.deepEqual(preUpdateFailure(damaged), { screen: 'copia antes de actualizar: copia dañada', message: PRE_UPDATE_DAMAGED_MESSAGE });

  const blocked = path.join(root, 'ocupado');
  fs.writeFileSync(blocked, 'x');
  const notWritten = await backupBeforeMigrating({ db, dir: blocked, migrations }).catch((e) => e);
  assert.ok(notWritten instanceof Error && !(notWritten instanceof DamagedCopyError));
  assert.equal(preUpdateFailure(notWritten).message, PRE_UPDATE_WRITE_MESSAGE);
  assert.match(preUpdateFailure(notWritten).screen, /no se pudo escribir/);

  for (const message of [PRE_UPDATE_DAMAGED_MESSAGE, PRE_UPDATE_WRITE_MESSAGE]) {
    assert.doesNotMatch(message, /soporte/i);
    assert.match(message, /avisar al administrador/i);
    // La ayuda de Inicio explica cada aviso (RD-11).
    const firstSentence = message.split(', así que')[0];
    assert.ok(
      helpPage('inicio').messages.some((text) => text.startsWith(firstSentence)),
      firstSentence,
    );
  }
});
