import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { migrationStatus, readMigrations } from './db/migrate.js';
import { DEFAULT_TIME_ZONE, formatDate } from '../renderer/js/shared/format.js';

export const DAILY_FILE = 'copia-diaria.db';
export const PRE_UPDATE_FILE = 'antes-de-actualizar.db';
const HOUR = 60 * 60 * 1000;
const SIDECAR_SUFFIXES = ['-journal', '-wal', '-shm'];
const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

// La copia salió dañada: casi siempre quiere decir que la base de origen tiene un problema.
export class DamagedCopyError extends Error {}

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

function removeSidecars(file) {
  for (const suffix of SIDECAR_SUFFIXES) fs.rmSync(`${file}${suffix}`, { force: true });
}

export function removeTemp(temp) {
  fs.rmSync(temp, { force: true });
  removeSidecars(temp);
}

// En Windows, el antivirus o el indexador pueden tener la copia anterior abierta unos instantes.
export async function renameWithRetry(from, to, { rename = fs.renameSync, platform = process.platform, attempts = 3, waitMs = 200 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      if (platform !== 'win32' || attempt >= attempts || !RENAME_RETRY_CODES.has(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

export function fsyncPath(target, flags) {
  const fd = fs.openSync(target, flags);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// Escribe la copia en un temporal, la comprueba y solo entonces reemplaza la anterior.
// Si algo falla, la copia anterior queda como estaba y no queda ningún temporal.
export async function writeCheckedCopy({ db, file, now = new Date(), check = checkCopyInWorker, rename }) {
  const dir = path.dirname(file);
  const temp = `${file}.tmp`;
  fs.mkdirSync(dir, { recursive: true });
  removeTemp(temp);
  const migrations = db.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
  try {
    await db.backup(temp);
    const problem = await check(temp, migrations);
    if (problem) throw new DamagedCopyError(`La copia nueva no pasó la comprobación y se descartó: ${problem}`);
    // La fecha del archivo es la de la copia: con ella se sabe si ya hay copia de hoy.
    fs.utimesSync(temp, now, now);
    fsyncPath(temp, 'r+');
    // Un -wal o -shm que quedó de la copia anterior se mezclaría con la nueva al abrirla.
    removeSidecars(file);
    await renameWithRetry(temp, file, { rename });
  } catch (error) {
    removeTemp(temp);
    throw error;
  }
  // Windows no permite fsync de una carpeta.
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
// El instalador la pide aunque no haya migraciones pendientes (evenWithoutChanges).
export async function backupBeforeMigrating({
  db,
  dir,
  migrations = readMigrations(),
  now = new Date(),
  check,
  evenWithoutChanges = false,
}) {
  const { applied, pending } = migrationStatus(db, migrations);
  if (applied === 0 || (pending.length === 0 && !evenWithoutChanges)) return false;
  await writeCheckedCopy({ db, file: path.join(dir, PRE_UPDATE_FILE), now, check });
  return true;
}

export const PRE_UPDATE_DAMAGED_MESSAGE =
  'La copia de la base que se hace antes de actualizar salió dañada, así que no se actualizó nada. La base de esta computadora puede tener un problema. Avisar al administrador antes de seguir usando el programa.';
export const PRE_UPDATE_WRITE_MESSAGE =
  'No se pudo guardar la copia de la base que se hace antes de actualizar, así que no se cambió nada. Puede faltar espacio en el disco o la carpeta de copias puede estar bloqueada. Liberar espacio y volver a abrir el programa; si sale el mismo aviso, avisar al administrador.';

// Qué decirle a la persona y qué anotar en el log cuando falla la copia antes de actualizar.
export function preUpdateFailure(error) {
  if (error instanceof DamagedCopyError) return { screen: 'copia antes de actualizar: copia dañada', message: PRE_UPDATE_DAMAGED_MESSAGE };
  return { screen: 'copia antes de actualizar: no se pudo escribir', message: PRE_UPDATE_WRITE_MESSAGE };
}

// Copia al arrancar y luego revisa cada hora si cambió el día. Un fallo va al log y la app sigue (RD-35).
// El mismo error se anota una vez por día local, no cada hora, hasta que una copia salga bien.
export function scheduleDailyBackups({
  db,
  dir,
  logError,
  now = () => new Date(),
  intervalMs = HOUR,
  check,
  timeZone = DEFAULT_TIME_ZONE,
}) {
  let running = null;
  let stopped = false;
  let lastLogged = null;

  function run() {
    if (stopped) return Promise.resolve(false);
    const at = now();
    running ??= createDailyBackup({ db, dir, now: at, check, timeZone })
      .then((created) => {
        lastLogged = null;
        return created;
      })
      .catch((error) => {
        const key = `${formatDate(at, timeZone)} ${error?.message}`;
        if (!stopped && key !== lastLogged) {
          lastLogged = key;
          logError({ source: 'main', screen: 'copia diaria', error });
        }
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
    // Devuelve la copia en curso, para esperarla antes de cerrar la base.
    stop() {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      return running ?? Promise.resolve(false);
    },
  };
}
