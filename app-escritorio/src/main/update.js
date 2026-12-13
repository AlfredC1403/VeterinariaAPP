import fs from 'node:fs';
import { openDatabase } from './db/database.js';
import { migrate, readMigrations } from './db/migrate.js';
import { backupBeforeMigrating } from './backup.js';

// El instalador abre el programa nuevo con esta opción antes de terminar (Fase 12): copia y migra la base sin abrir
// ninguna ventana. Si devuelve algo distinto de 0, el instalador vuelve a dejar la versión anterior.
export const UPDATE_FLAG = '--actualizar';

export const UPDATE_EXIT = Object.freeze({ ok: 0, open: 1, backup: 2, migrate: 3, running: 4, unexpected: 9 });

export function isUpdateRun(argv = process.argv) {
  return argv.includes(UPDATE_FLAG);
}

// En una instalación nueva no hay base todavía: la crea el primer arranque normal.
export async function runUpdate({ file, backupDir, migrations = readMigrations(), logError, check, now = new Date() }) {
  if (!fs.existsSync(file)) return UPDATE_EXIT.ok;
  let db;
  try {
    db = openDatabase(file);
  } catch (error) {
    logError({ source: 'main', screen: 'actualización: abrir la base', error });
    return UPDATE_EXIT.open;
  }
  try {
    try {
      // La copia se hace en cada actualización (RD-34), aunque la versión nueva no traiga cambios a la base.
      await backupBeforeMigrating({ db, dir: backupDir, migrations, now, check, evenWithoutChanges: true });
    } catch (error) {
      logError({ source: 'main', screen: 'actualización: copia antes de actualizar', error });
      return UPDATE_EXIT.backup;
    }
    try {
      migrate(db, migrations);
    } catch (error) {
      logError({ source: 'main', screen: 'actualización: cambios a la base', error });
      return UPDATE_EXIT.migrate;
    }
    return UPDATE_EXIT.ok;
  } finally {
    db.close();
  }
}

// Siempre termina el proceso: si no, el instalador esperaría para siempre a un programa que no se cierra.
export async function exitAfterUpdate({ run, exit, logError }) {
  let code;
  try {
    code = await run();
  } catch (error) {
    logError({ source: 'main', screen: 'actualización', error });
    code = UPDATE_EXIT.unexpected;
  }
  exit(code);
}
