// Cola de entradas y salidas registradas sin conexión. El almacenamiento se inyecta
// (IndexedDB en el navegador, memoria en las pruebas) y debe ofrecer all(), put(item) y delete(id).
// Varias pestañas comparten el almacenamiento: `withLock` hace que solo una envíe a la vez y
// `channel` (un BroadcastChannel) avisa a las demás de cada cambio.
import { parseQuantity } from './quantity.js';

export const QUEUE_ENDPOINTS = { entry: '/api/operations/entry', output: '/api/operations/output' };
export const QUEUE_STATUS = { pending: 'pending', error: 'error' };

// 502, 503 y 504 son de nginx con la app detenida: es lo mismo que no tener conexión.
const RETRY_LATER_STATUSES = new Set([0, 408, 429, 502, 503, 504]);
const DEFAULT_ERROR = 'El servidor no aceptó la operación.';
// Tras estas fallas del servidor seguidas, la operación queda con error para que no trabe las de atrás.
export const MAX_SERVER_FAILURES = 3;
const SERVER_FAILURE_MESSAGE =
  'El servidor no pudo guardar esta operación después de varios intentos. Reintentar más tarde; si vuelve a fallar, avisar al superadmin.';

// Qué hacer con un envío fallido: esperar y reintentar, pausar hasta volver a entrar, dejarla para
// cuando entre su usuario, contar una falla del servidor o marcarla con error.
export function classifyFailure(error) {
  const status = error?.status ?? 0;
  if (error?.offline || RETRY_LATER_STATUSES.has(status)) return 'retry-later';
  if (status >= 500) return 'server-error';
  if (status === 401) return 'paused';
  if (error?.code === 'user_changed') return 'other-user';
  return 'failed';
}

// Un rechazo por la existencia o por un producto desactivado se puede resolver y reintentar;
// uno por la hora, la fecha de la operación, la sucursal o un permiso no cambia aunque se vuelva a enviar.
export function isRetryable(error) {
  return error?.status === 422 && !error.fields?.occurredAt && !error.fields?.operationDate;
}

export function failureMessage(error) {
  const fieldMessages = Object.values(error?.fields ?? {}).filter(Boolean);
  if (fieldMessages.length) return fieldMessages.join(' ');
  return error?.message || DEFAULT_ERROR;
}

// Dos pestañas pueden dar el mismo número a la vez; entonces decide la hora de registro.
function sortQueue(items) {
  return [...items].sort((a, b) => a.seq - b.seq || a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
}

export function queueCounts(items, userId) {
  const counts = { pending: 0, failed: 0, others: 0 };
  for (const item of items) {
    if (item.userId !== userId) counts.others += 1;
    else if (item.status === QUEUE_STATUS.error) counts.failed += 1;
    else counts.pending += 1;
  }
  return counts;
}

// Texto del indicador de la barra superior; el tono solo refuerza lo que dice el texto.
export function syncStatusLabel({ pending, failed, others }) {
  const parts = [];
  if (pending) parts.push(`${pending} ${pending === 1 ? 'pendiente' : 'pendientes'}`);
  if (failed) parts.push(`${failed} con error`);
  if (parts.length) return { tone: failed ? 'error' : 'pending', text: parts.join(', ') };
  if (others) return { tone: 'pending', text: `${others} de otro usuario` };
  return { tone: 'ok', text: 'Sincronizado' };
}

// Cuánto cambia la existencia de un producto por lo que falta subir, en milésimas.
// Las que quedaron con error no cuentan: el servidor ya las rechazó.
export function pendingStockChange(items, { productId, branchId }) {
  let change = 0;
  for (const item of items) {
    if (item.status !== QUEUE_STATUS.pending || item.body.productId !== productId || item.branchId !== branchId) continue;
    const parsed = parseQuantity(item.body.quantity, { allowFraction: true });
    if (!parsed.ok) continue;
    change += item.kind === 'entry' ? parsed.value : -parsed.value;
  }
  return change;
}

// Operaciones guardadas agrupadas por usuario, para avisar en la pantalla de entrada.
export function waitingByUser(items) {
  const groups = new Map();
  for (const item of items) {
    const group = groups.get(item.userId) ?? { userName: item.summary.userName, count: 0 };
    group.count += 1;
    groups.set(item.userId, group);
  }
  return [...groups.values()];
}

export function createSyncQueue({ store, send, withLock = (work) => work(), channel = null }) {
  const listeners = new Set();
  let paused = false;
  let running = null;

  const notifyHere = () => listeners.forEach((listener) => listener());
  const notify = () => {
    notifyHere();
    channel?.postMessage('changed');
  };
  channel?.addEventListener('message', notifyHere);

  async function list() {
    return sortQueue(await store.all());
  }

  async function find(id) {
    return (await store.all()).find((item) => item.id === id) ?? null;
  }

  async function add({ id, kind, branchId, userId, body, summary, recordedAt }) {
    if (!QUEUE_ENDPOINTS[kind]) throw new Error(`Tipo de operación sin cola: ${kind}`);
    const items = await store.all();
    if (items.some((item) => item.id === id)) return items.find((item) => item.id === id);
    const seq = items.reduce((max, item) => Math.max(max, item.seq), 0) + 1;
    const item = {
      id,
      seq,
      kind,
      branchId,
      userId,
      body: { ...body, id, occurredAt: recordedAt },
      summary,
      recordedAt,
      status: QUEUE_STATUS.pending,
      error: null,
    };
    await store.put(item);
    notify();
    return item;
  }

  // Envía en orden de registro, de uno en uno, solo lo del usuario con sesión.
  async function run(userId) {
    const result = { status: 'done', sent: 0, failed: 0 };
    const items = (await list()).filter((item) => item.userId === userId && item.status === QUEUE_STATUS.pending);
    for (const item of items) {
      try {
        await send(item);
      } catch (error) {
        const action = classifyFailure(error);
        if (action === 'retry-later') return { ...result, status: 'offline' };
        // La sesión del navegador ya es de otro usuario: lo de este espera a que vuelva a entrar.
        if (action === 'other-user') return { ...result, status: 'user_changed' };
        if (action === 'paused') {
          paused = true;
          notify();
          return { ...result, status: 'paused' };
        }
        if (action === 'server-error') {
          const serverFailures = (item.serverFailures ?? 0) + 1;
          if (serverFailures < MAX_SERVER_FAILURES) {
            await store.put({ ...item, serverFailures });
            return { ...result, status: 'offline' };
          }
          await store.put({ ...item, status: QUEUE_STATUS.error, error: SERVER_FAILURE_MESSAGE, retryable: true, serverFailures: 0 });
          result.failed += 1;
          notify();
          continue;
        }
        await store.put({
          ...item,
          status: QUEUE_STATUS.error,
          error: failureMessage(error),
          retryable: isRetryable(error),
          serverFailures: 0,
        });
        result.failed += 1;
        notify();
        continue;
      }
      await store.delete(item.id);
      result.sent += 1;
      notify();
    }
    return result;
  }

  return {
    list,
    add,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    resume() {
      paused = false;
    },
    sync(userId) {
      if (paused) return Promise.resolve({ status: 'paused', sent: 0, failed: 0 });
      if (!running) running = withLock(() => run(userId)).finally(() => (running = null));
      return running;
    },
    async retry(id) {
      const item = await find(id);
      if (!item || item.status !== QUEUE_STATUS.error || !item.retryable) return false;
      await store.put({ ...item, status: QUEUE_STATUS.pending, error: null, retryable: false, serverFailures: 0 });
      notify();
      return true;
    },
    // Las pendientes solo se descartan con includePending: el superadmin lo hace con las de
    // un usuario que ya no va a volver a entrar en este equipo.
    async discard(id, { includePending = false } = {}) {
      const item = await find(id);
      if (!item || (item.status !== QUEUE_STATUS.error && !includePending)) return false;
      await store.delete(id);
      notify();
      return true;
    },
  };
}
