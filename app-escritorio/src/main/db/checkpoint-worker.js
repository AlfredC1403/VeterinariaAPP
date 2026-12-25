import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { BUSY_TIMEOUT_MS } from './database.js';

// Conexión propia para el checkpoint del WAL: en Windows tarda hasta 2 s y no debe correr dentro de un cobro.
const db = new Database(workerData.file);
db.pragma('synchronous = FULL');
db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);

// Un error que se repite en cada vuelta va al log una sola vez, hasta que un checkpoint salga bien.
let lastError = null;
const timer = setInterval(() => {
  try {
    db.pragma('wal_checkpoint(PASSIVE)');
    lastError = null;
  } catch (error) {
    if (error.message !== lastError) parentPort.postMessage({ error: error.message });
    lastError = error.message;
  }
}, workerData.intervalMs);

parentPort.on('message', (message) => {
  if (message !== 'stop') return;
  clearInterval(timer);
  db.close();
  parentPort.close();
});
