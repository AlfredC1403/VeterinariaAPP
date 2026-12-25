import { Worker } from 'node:worker_threads';

export const CHECKPOINT_INTERVAL_MS = 10_000;
export const CHECKPOINT_SCREEN = 'checkpoint de la base';
// Fallos seguidos (un minuto con vueltas de 10 s) tras los que el hilo termina y vuelve el checkpoint automático.
export const MAX_FAILURES = 6;
// Unos 40 MB de WAL: diez veces el límite del checkpoint automático de SQLite.
export const WAL_WARN_PAGES = 10_000;

const createCheckpointWorker = (file, intervalMs) =>
  new Worker(new URL('./checkpoint-worker.js', import.meta.url), { workerData: { file, intervalMs } });

// Una vuelta del hilo. Un error repetido va al log una vez, hasta que un checkpoint salga bien.
export function createCheckpointRound({ checkpoint, report, maxFailures = MAX_FAILURES, walWarnPages = WAL_WARN_PAGES }) {
  let lastError = null;
  let failures = 0;
  let walWarned = false;
  return () => {
    let result;
    try {
      result = checkpoint();
    } catch (error) {
      failures += 1;
      if (failures >= maxFailures) throw new Error(`El checkpoint falló ${failures} veces seguidas: ${error.message}`);
      if (error.message !== lastError) report(error.message);
      lastError = error.message;
      return;
    }
    failures = 0;
    lastError = null;
    // Un lector que no suelta la base o escrituras sin pausa impiden vaciar el WAL, y PASSIVE no lo dice con un error.
    if (result.log < walWarnPages) {
      walWarned = false;
    } else if (!walWarned) {
      walWarned = true;
      report(`El WAL tiene ${result.log} páginas y el checkpoint pasó ${result.checkpointed} al archivo principal`);
    }
  };
}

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
  const report = (error) => logError?.({ source: 'main', screen: CHECKPOINT_SCREEN, error });
  const previousPages = db.pragma('wal_autocheckpoint', { simple: true });
  const restore = () => {
    if (restored || !db.open) return;
    restored = true;
    try {
      db.pragma(`wal_autocheckpoint = ${previousPages}`);
    } catch (error) {
      report(error);
    }
  };

  const worker = createWorker(file, intervalMs);
  try {
    db.pragma('wal_autocheckpoint = 0');
  } catch (error) {
    worker.terminate();
    throw error;
  }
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
  // Va después de on('message'), que vuelve a sujetar el proceso. stop() lo sujeta hasta que el hilo termine.
  worker.unref();

  return {
    stop() {
      if (!stopped) {
        stopped = true;
        worker.ref();
        worker.postMessage('stop');
      }
      return exited.then(restore);
    },
  };
}
