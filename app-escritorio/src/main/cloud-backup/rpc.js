import { UserError } from '../errors.js';
import { problemEntry } from './service.js';

// Pedidos con respuesta entre el programa y el proceso del respaldo. port: { post(message), onMessage(handler) }.
// handlers atiende los pedidos del otro lado. Un UserError cruza con su texto, código y campo; cualquier otro error
// llega como un error común con su mensaje.
export function createPeer(port, handlers = {}) {
  let nextId = 1;
  const pending = new Map();

  function settle(id, outcome) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (outcome.ok) entry.resolve(outcome.value);
    else entry.reject(outcome.error);
  }

  async function answer({ id, method, args }) {
    try {
      const handler = handlers[method];
      if (!handler) throw new Error(`Pedido desconocido: ${method}`);
      port.post({ reply: id, ok: true, value: (await handler(args)) ?? null });
    } catch (error) {
      const user = error instanceof UserError;
      port.post({
        reply: id,
        ok: false,
        error: { message: error?.message ?? String(error), user, code: error?.code, field: error?.field },
      });
    }
  }

  port.onMessage((message) => {
    if (message?.reply !== undefined) {
      const { error } = message;
      settle(message.reply, {
        ok: message.ok,
        value: message.value,
        error: error && (error.user ? new UserError(error.message, { code: error.code, field: error.field }) : new Error(error.message)),
      });
    } else if (message?.method) {
      answer(message);
    }
  });

  return {
    request(method, args = null, { timeoutMs = 15_000 } = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => settle(id, { ok: false, error: new Error(`${method} no respondió en ${timeoutMs} ms`) }), timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try {
          port.post({ id, method, args });
        } catch (error) {
          settle(id, { ok: false, error });
        }
      });
    },
    // El otro lado se cerró: lo que esperaba respuesta falla de inmediato.
    close(reason) {
      for (const id of [...pending.keys()]) settle(id, { ok: false, error: new Error(reason) });
    },
  };
}

const MINUTE = 60_000;
// El permiso de Google puede tardar hasta 5 minutos en darse en el navegador.
const CONNECT_TIMEOUT_MS = 6 * MINUTE;

// Mantiene abierto el proceso del respaldo (plan, sección 5): si se cierra sin pedirlo, lo anota en el log y lo vuelve
// a abrir, esperando el doble cada vez que se cae seguido, hasta 10 minutos. spawn() devuelve el proceso:
// { post, onMessage, onExit(handler(code)), kill }. init() da los datos con que arranca, leídos de nuevo en cada arranque.
// handlers atiende lo que pide el proceso (guardar la cuenta, abrir el navegador).
export function superviseCloudBackup({
  spawn,
  init,
  handlers,
  logError,
  restartMs = 5000,
  maxRestartMs = 10 * MINUTE,
  stableMs = 10 * MINUTE,
  stopTimeoutMs = 10_000,
  now = () => Date.now(),
}) {
  let child = null;
  let peer = null;
  let stopping = false;
  let delay = restartMs;
  let restartTimer = null;

  function launch() {
    restartTimer = null;
    const startedAt = now();
    const current = spawn();
    child = current;
    peer = createPeer(current, handlers);
    const thisPeer = peer;
    current.onExit((code) => {
      thisPeer.close('El proceso del respaldo se cerró');
      if (child === current) child = null;
      if (stopping) return;
      delay = now() - startedAt >= stableMs ? restartMs : delay;
      logError(problemEntry(new Error(`El proceso del respaldo se cerró (código ${code}); se abre de nuevo en ${delay / 1000} s`)));
      restartTimer = setTimeout(launch, delay);
      delay = Math.min(delay * 2, maxRestartMs);
    });
    let config;
    try {
      config = init();
    } catch (error) {
      logError(problemEntry(error));
      current.kill();
      return;
    }
    // Si no arranca, el proceso lo anota y se cierra: el reinicio de arriba lo vuelve a intentar.
    peer.request('init', config, { timeoutMs: MINUTE }).catch(() => {});
  }

  function request(method, args, options) {
    if (!child) return Promise.reject(new Error('El proceso del respaldo no está abierto'));
    return peer.request(method, args, options);
  }

  launch();
  return {
    status: () => request('status'),
    connect: (args) => request('connect', args, { timeoutMs: CONNECT_TIMEOUT_MS }),
    cancelConnect: () => request('cancelConnect'),
    setRateLimit: (args) => request('setRateLimit', args),
    uploadNow: () => request('uploadNow'),
    // Lo pide el cierre de caja: si el proceso no responde, el paquete sale igual en la próxima vuelta por tiempo.
    requestPackage() {
      request('requestPackage').catch(() => {});
    },
    // Pide al proceso que termine la vuelta en curso y cierre su base. Si no termina a tiempo, se cierra a la fuerza:
    // lo que esté a medias queda como tras un corte de luz, que el respaldo ya resuelve al arrancar.
    stop() {
      stopping = true;
      clearTimeout(restartTimer);
      const current = child;
      if (!current) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          current.kill();
          resolve();
        }, stopTimeoutMs);
        current.onExit(() => {
          clearTimeout(timer);
          resolve();
        });
        peer.request('stop', null, { timeoutMs: stopTimeoutMs }).catch(() => {});
      });
    },
  };
}
