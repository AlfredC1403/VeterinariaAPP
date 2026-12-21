// Espera a que terminen las tareas en curso antes de cerrar la base, con un tope para que el programa siempre cierre.
export const SHUTDOWN_LIMIT_MS = 60_000;

export function settleWithin(promises, limitMs = SHUTDOWN_LIMIT_MS, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimer(() => resolve('limit'), limitMs);
  });
  const all = Promise.allSettled(promises.filter(Boolean)).then(() => 'done');
  return Promise.race([all, limit]).finally(() => clearTimer(timer));
}
