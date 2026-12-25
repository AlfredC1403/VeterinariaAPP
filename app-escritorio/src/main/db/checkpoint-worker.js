import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { BUSY_TIMEOUT_MS } from './database.js';
import { createCheckpointRound } from './checkpoints.js';

// Conexión propia para el checkpoint del WAL: en Windows tarda hasta 2 s y no debe correr dentro de un cobro.
const db = new Database(workerData.file);
db.pragma('synchronous = FULL');
db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);

const round = createCheckpointRound({
  checkpoint: () => db.pragma('wal_checkpoint(PASSIVE)')[0],
  report: (error) => parentPort.postMessage({ error }),
});
const timer = setInterval(() => {
  try {
    round();
  } catch (error) {
    // El error termina el hilo y el programa vuelve al checkpoint automático.
    clearInterval(timer);
    db.close();
    throw error;
  }
}, workerData.intervalMs);

parentPort.on('message', (message) => {
  if (message !== 'stop') return;
  clearInterval(timer);
  db.close();
  parentPort.close();
});
