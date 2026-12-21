import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

// El respaldo en la nube corre con prioridad baja y, con la computadora ocupada, puede tardar segundos en soltar la
// base: con menos espera, la venta o el cierre que llega en ese momento falla en vez de esperar.
export const BUSY_TIMEOUT_MS = 15_000;

// Las transacciones empiezan con BEGIN IMMEDIATE: una que lee y después escribe mientras otra conexión escribe falla en
// el acto con SQLITE_BUSY, sin esperar busy_timeout. Una que solo lee y no debe frenar a nadie usa .deferred().
function immediateTransactions(db) {
  const transaction = db.transaction.bind(db);
  db.transaction = (fn) => transaction(fn).immediate;
}

// WAL con synchronous=FULL: una operación confirmada sobrevive a un corte de luz (plan, sección 2).
export function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
    immediateTransactions(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
