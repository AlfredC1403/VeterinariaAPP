import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { migrationStatus, readMigrations } from './db/migrate.js';
import { DEFAULT_TIME_ZONE, formatDate } from '../renderer/js/shared/format.js';

export const DAILY_FILE = 'copia-diaria.db';
export const PRE_UPDATE_FILE = 'antes-de-actualizar.db';
const HOUR = 60 * 60 * 1000;
const TEMP_SUFFIXES = ['', '-journal', '-wal', '-shm'];

// Abre la copia, la deja sin archivos -wal ni -shm y la revisa entera. Devuelve el problema encontrado, o null.
export function checkCopy(file, expectedMigrations) {
  let copy;
  try {
    copy = new Database(file, { fileMustExist: true });
    copy.pragma('journal_mode = DELETE');
    const result = copy.pragma('integrity_check').map((row) => row.integrity_check);
    if (result.length !== 1 || result[0] !== 'ok') return `integrity_check: ${result.slice(0, 5).join('; ')}`;
    const migrations = copy.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
    if (migrations !== expectedMigrations) return `la copia tiene ${migrations} migraciones y la base ${expectedMigrations}`;
    return null;
  } catch (error) {
    return error.message;
  } finally {
    copy?.close();
  }
}

// integrity_check tarda segundos con una base grande: corre en otro hilo para no detener la app.
export function checkCopyInWorker(file, expectedMigrations) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./backup-worker.js', import.meta.url), { workerData: { file, expectedMigrations } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`La comprobación de la copia terminó sin respuesta (código ${code})`)));
  });
}

function removeTemp(temp) {
  for (const suffix of TEMP_SUFFIXES) fs.rmSync(`${temp}${suffix}`, { force: true });
}

function fsyncPath(target, flags) {
  const fd = fs.openSync(target, flags);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// Escribe la copia en un temporal, la comprueba y solo entonces reemplaza la anterior.
// Si algo falla, la copia anterior queda como estaba y no queda ningún temporal.
export async function writeCheckedCopy({ db, file, now = new Date(), check = checkCopyInWorker }) {
  const dir = path.dirname(file);
  const temp = `${file}.tmp`;
  fs.mkdirSync(dir, { recursive: true });
  removeTemp(temp);
  const migrations = db.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
  try {
    await db.backup(temp);
    const problem = await check(temp, migrations);
    if (problem) throw new Error(`La copia nueva no pasó la comprobación y se descartó: ${problem}`);
    // La fecha del archivo es la de la copia: con ella se sabe si ya hay copia de hoy.
    fs.utimesSync(temp, now, now);
    fsyncPath(temp, 'r+');
    fs.renameSync(temp, file);
  } catch (error) {
    removeTemp(temp);
    throw error;
  }
  // Windows no deja abrir una carpeta para fsync; allí el cambio de nombre ya queda en disco al volver.
  if (process.platform !== 'win32') fsyncPath(dir, 'r');
}

// La fecha local de la sucursal decide el día (RD-36), no la fecha UTC.
export function hasCopyFromToday(file, now = new Date(), timeZone = DEFAULT_TIME_ZONE) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  return formatDate(stat.mtime, timeZone) === formatDate(now, timeZone);
}

export async function createDailyBackup({ db, dir, now = new Date(), timeZone = DEFAULT_TIME_ZONE, check }) {
  const file = path.join(dir, DAILY_FILE);
  if (hasCopyFromToday(file, now, timeZone)) return false;
  await writeCheckedCopy({ db, file, now, check });
  return true;
}

// Copia antes de aplicar migraciones nuevas a una base que ya tenía datos (RD-34). Una base recién creada no la necesita.
export async function backupBeforeMigrating({ db, dir, migrations = readMigrations(), now = new Date(), check }) {
  const { applied, pending } = migrationStatus(db, migrations);
  if (applied === 0 || pending.length === 0) return false;
  await writeCheckedCopy({ db, file: path.join(dir, PRE_UPDATE_FILE), now, check });
  return true;
}

// Copia al arrancar y luego revisa cada hora si cambió el día. Un fallo va al log y la app sigue (RD-35).
export function scheduleDailyBackups({ db, dir, logError, now = () => new Date(), intervalMs = HOUR, check }) {
  let running = null;
  let stopped = false;

  function run() {
    if (stopped) return Promise.resolve(false);
    running ??= createDailyBackup({ db, dir, now: now(), check })
      .catch((error) => {
        if (!stopped) logError({ source: 'main', screen: 'copia diaria', error });
        return false;
      })
      .finally(() => (running = null));
    return running;
  }

  const first = setTimeout(run, 0);
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return {
    run,
    stop() {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}
