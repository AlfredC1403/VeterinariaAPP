// Las operaciones que la prueba de cortes de luz interrumpe, corridas igual que en la app. La usan el proceso que se
// mata y la prueba, que repite la operación después del corte.
import path from 'node:path';
import { openDatabase } from '../../../src/main/db/database.js';
import { registerSale } from '../../../src/main/sales.js';
import { registerCreditPayment } from '../../../src/main/credit.js';
import { closeCash } from '../../../src/main/cash.js';
import { createDailyBackup } from '../../../src/main/backup.js';
import { makeBase, makePackage } from '../../../src/main/cloud-backup/local.js';
import { createQueue } from '../../../src/main/cloud-backup/queue.js';
import { runUpdate } from '../../../src/main/update.js';

export function shopPaths(dir) {
  return { file: path.join(dir, 'veterinaria.db'), copies: path.join(dir, 'copias'), queue: path.join(dir, 'cola') };
}

const RECORDS = { sale: registerSale, creditPayment: registerCreditPayment, closeCash };

// operation: { kind, actor, args, publicKeyPem }.
export async function runOperation(dir, { kind, actor, args, publicKeyPem }) {
  const { file, copies, queue } = shopPaths(dir);
  if (kind === 'update') {
    return runUpdate({
      file,
      backupDir: copies,
      logError: ({ error }) => {
        throw error;
      },
    });
  }
  const db = openDatabase(file);
  try {
    if (Object.hasOwn(RECORDS, kind)) return RECORDS[kind](db, actor, args);
    if (kind === 'dailyBackup') return await createDailyBackup({ db, dir: copies });
    const make = { package: makePackage, base: makeBase }[kind];
    return await make({ db, queue: createQueue(queue), publicKeyPem });
  } finally {
    db.close();
  }
}
