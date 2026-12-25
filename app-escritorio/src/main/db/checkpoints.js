import { Worker } from 'node:worker_threads';

// SQLite hace el checkpoint cada 1000 páginas del WAL, dentro de la escritura que pasa ese límite.
export const AUTOCHECKPOINT_PAGES = 1000;
export const CHECKPOINT_INTERVAL_MS = 10_000;

const createCheckpointWorker = (file, intervalMs) =>
  new Worker(new URL('./checkpoint-worker.js', import.meta.url), { workerData: { file, intervalMs } });

// El checkpoint pasa a un hilo aparte cada intervalMs. Si el hilo falla, la base vuelve al checkpoint automático.
export function startBackgroundCheckpoints({
  db,
  file,
  intervalMs = CHECKPOINT_INTERVAL_MS,
  logError,
  createWorker = createCheckpointWorker,
}) {
  let stopped = false;
  let failed = false;
  let restored = false;
  const restore = () => {
    if (restored || !db.open) return;
    restored = true;
    db.pragma(`wal_autocheckpoint = ${AUTOCHECKPOINT_PAGES}`);
  };
  const report = (error) => logError?.({ source: 'main', screen: 'checkpoint de la base', error });

  const worker = createWorker(file, intervalMs);
  db.pragma('wal_autocheckpoint = 0');
  const exited = new Promise((resolve) => worker.once('exit', resolve));
  worker.on('message', (message) => {
    if (message?.error) report(new Error(message.error));
  });
  worker.on('error', (error) => {
    failed = true;
    report(error);
    restore();
  });
  worker.on('exit', (code) => {
    if (stopped || failed) return;
    report(new Error(`El hilo del checkpoint terminó con código ${code}`));
    restore();
  });

  return {
    stop() {
      if (!stopped) {
        stopped = true;
        worker.postMessage('stop');
      }
      return exited.then(restore);
    },
  };
}
