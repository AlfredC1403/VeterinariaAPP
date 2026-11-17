// Proceso que empieza una venta y se queda congelado justo antes de guardar los pagos, para que la prueba lo mate.
import Database from 'better-sqlite3';
import { registerSale } from '../../../src/main/sales.js';

const [dbPath, saleArgs, actorArgs] = process.argv.slice(2);
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('foreign_keys = ON');
const prepare = db.prepare.bind(db);
db.prepare = (sql) => {
  if (sql.startsWith('INSERT INTO sale_payments')) {
    process.stdout.write('guardando\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  return prepare(sql);
};
registerSale(db, JSON.parse(actorArgs), JSON.parse(saleArgs));
