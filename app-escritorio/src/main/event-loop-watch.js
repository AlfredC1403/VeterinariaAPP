// Anota en el log cuando el proceso principal estuvo detenido: mientras tanto ninguna pantalla carga ni recibe respuesta.
// La línea dice cuánto duró y cuál fue el último pedido de la pantalla, por ejemplo una consulta que esperó busy_timeout.
// Queda como vigilancia permanente del programa, no solo para diagnosticar el CI.
import { performance } from 'node:perf_hooks';
import { activeResources } from './process-state.js';

export const BLOCK_THRESHOLD_MS = 2000;
export const CHECK_EVERY_MS = 500;
export const BLOCK_LOG_EVERY_MS = 60_000;
// Un salto mayor es la computadora suspendida aunque no haya llegado el evento suspend, o resume se perdió.
export const MAX_STALL_MS = 5 * 60_000;
export const STALL_SCREEN = 'proceso principal';

export function watchEventLoop({
  logError,
  thresholdMs = BLOCK_THRESHOLD_MS,
  intervalMs = CHECK_EVERY_MS,
  logEveryMs = BLOCK_LOG_EVERY_MS,
  maxStallMs = MAX_STALL_MS,
  now = () => performance.now(),
  resources = () => activeResources(),
  setTimer = setInterval,
  clearTimer = clearInterval,
}) {
  let last = now();
  let loggedAt = null;
  let lastCall = null;
  let paused = false;

  function check() {
    const at = now();
    const stalled = at - last - intervalMs;
    last = at;
    if (stalled > maxStallMs) {
      paused = false;
      return;
    }
    if (paused || stalled <= thresholdMs) return;
    if (loggedAt !== null && at - loggedAt < logEveryMs) return;
    loggedAt = at;
    const call = lastCall
      ? `${lastCall.name}, que tardó ${Math.round(lastCall.ms)} ms y terminó hace ${Math.round(at - lastCall.endedAt)} ms`
      : 'ninguno';
    logError({
      source: 'main',
      screen: STALL_SCREEN,
      error: new Error(
        `El proceso principal estuvo detenido ${Math.round(stalled)} ms. Último pedido de la pantalla: ${call}. ` +
          `Pendientes del proceso: ${resources()}.`,
      ),
    });
  }

  const timer = setTimer(check, intervalMs);
  timer?.unref?.();

  return {
    // Mide la parte síncrona del pedido: la que puede detener el proceso, como una consulta que espera la base.
    track(name, run) {
      const started = now();
      try {
        return run();
      } finally {
        const endedAt = now();
        lastCall = { name, ms: endedAt - started, endedAt };
      }
    },
    // Con la computadora suspendida el reloj sigue y la pausa parecería una detención.
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      last = now();
    },
    stop() {
      clearTimer(timer);
    },
  };
}
