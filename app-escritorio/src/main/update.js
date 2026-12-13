import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from './db/database.js';
import { migrate, migrationStatus, readMigrations } from './db/migrate.js';
import { PRE_UPDATE_FILE, writeCheckedCopy } from './backup.js';

// El instalador abre el programa nuevo con esta opción antes de terminar (Fase 12): copia y migra la base sin abrir
// ninguna ventana. Si devuelve algo distinto de 0, el instalador vuelve a dejar la versión anterior.
export const UPDATE_FLAG = '--actualizar';

export const UPDATE_EXIT = Object.freeze({ ok: 0, open: 1, backup: 2, migrate: 3, running: 4 });

export function isUpdateRun(argv = process.argv) {
  return argv.includes(UPDATE_FLAG);
}

// La copia se hace en cada actualización (RD-34), aunque la versión nueva no traiga cambios a la base.
export async function backupBeforeUpdate({ db, dir, migrations = readMigrations(), now = new Date(), check }) {
  if (migrationStatus(db, migrations).applied === 0) return false;
  await writeCheckedCopy({ db, file: path.join(dir, PRE_UPDATE_FILE), now, check });
  return true;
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
      await backupBeforeUpdate({ db, dir: backupDir, migrations, now, check });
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
