// Sirve las pantallas por app://local/. Una lectura que pasa de slowMs se anota en el log con el estado del proceso,
// para distinguir un grupo de hilos de Node lleno de un archivo que no se abre.
import fs from 'node:fs';
import path from 'node:path';
import { CONTENT_SECURITY_POLICY, contentType, resolveAppFile } from './security.js';

export const SLOW_READ_MS = 5000;
// Lo que espera la comprobación del grupo de hilos antes de darlo por lleno.
export const PROBE_LIMIT_MS = 2000;
// Con muchas lecturas trabadas a la vez basta una línea por minuto en el log.
export const SLOW_LOG_EVERY_MS = 60_000;

// Cuenta los recursos pendientes del proceso por tipo, por ejemplo "FSReqPromise x4, Timeout x2".
export function activeResources(list = process.getActiveResourcesInfo()) {
  const counts = new Map();
  for (const name of list) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => `${name} x${count}`).join(', ') || 'ninguno';
}

// Un stat pasa por el mismo grupo de hilos que readFile: si no vuelve, el grupo está ocupado.
export function probeThreadPool({ dir, stat = fs.promises.stat, limitMs = PROBE_LIMIT_MS, now = Date.now } = {}) {
  const started = now();
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => resolve(`no contesta en ${limitMs} ms`), limitMs);
  });
  const answer = stat(dir).then(
    () => `contesta en ${now() - started} ms`,
    (error) => `contesta con error ${error.code ?? error.message}`,
  );
  return Promise.race([answer, limit]).finally(() => clearTimeout(timer));
}

export function createAppFileHandler({
  rendererDir,
  logError,
  readFile = fs.promises.readFile,
  probe = () => probeThreadPool({ dir: rendererDir }),
  resources = () => activeResources(),
  threadPoolSize = process.env.UV_THREADPOOL_SIZE ?? '4',
  slowMs = SLOW_READ_MS,
  logEveryMs = SLOW_LOG_EVERY_MS,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let reading = 0;
  let loggedAt = null;

  async function reportSlow(file) {
    if (loggedAt !== null && now() - loggedAt < logEveryMs) return;
    loggedAt = now();
    const open = reading;
    const pending = resources();
    const pool = await probe();
    const name = path.relative(rendererDir, file);
    logError({
      source: 'main',
      screen: 'app://',
      error: new Error(
        `La lectura de ${name} lleva más de ${slowMs} ms. Lecturas sin terminar: ${open}. ` +
          `Grupo de hilos (${threadPoolSize}): ${pool}. Pendientes del proceso: ${pending}.`,
      ),
    });
  }

  return async function handle(request) {
    const file = resolveAppFile(rendererDir, request.url);
    if (!file) return new Response('No encontrado', { status: 404 });
    reading += 1;
    const timer = setTimer(() => {
      reportSlow(file).catch((error) => logError({ source: 'main', screen: 'app://', error }));
    }, slowMs);
    let body;
    try {
      body = await readFile(file).catch(() => null);
    } finally {
      clearTimer(timer);
      reading -= 1;
    }
    if (!body) return new Response('No encontrado', { status: 404 });
    return new Response(body, {
      headers: { 'content-type': contentType(file), 'content-security-policy': CONTENT_SECURITY_POLICY },
    });
  };
}
