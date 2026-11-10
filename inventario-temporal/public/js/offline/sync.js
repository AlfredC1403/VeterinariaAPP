import { api } from '../api.js';
import { QUEUE_ENDPOINTS, createSyncQueue, queueCounts } from '../shared/sync-queue.js';
import { cacheStore, queueStore } from './store.js';

export const SYNC_INTERVAL_MS = 30_000;
// Un envío que no responde en este tiempo se reintenta en la siguiente vuelta.
const SEND_TIMEOUT_MS = 20_000;

export const queue = createSyncQueue({
  store: queueStore,
  send: (item) => api(QUEUE_ENDPOINTS[item.kind], { method: 'POST', body: item.body, userId: item.userId, timeoutMs: SEND_TIMEOUT_MS }),
  withLock: navigator.locks ? (work) => navigator.locks.request('inventario-sync', work) : undefined,
  channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel('inventario-queue') : null,
});

// Si el navegador no deja leer IndexedDB, la app sigue funcionando con conexión.
export async function queueItems() {
  try {
    return await queue.list();
  } catch {
    return [];
  }
}

export async function countsFor(userId) {
  return queueCounts(await queueItems(), userId);
}

export async function cacheMe(me) {
  try {
    await cacheStore.set('me', me);
  } catch {
    // Sin IndexedDB no se puede abrir la app sin conexión; con conexión no cambia nada.
  }
}

export async function cachedMe() {
  try {
    return (await cacheStore.get('me')) ?? null;
  } catch {
    return null;
  }
}

export async function refreshCatalog(branchId) {
  if (!branchId) return;
  try {
    const { items } = await api('/api/inventory/catalog', { query: { branchId } });
    await cacheStore.set(`catalog:${branchId}`, { savedAt: new Date().toISOString(), items });
  } catch {
    // Sin conexión queda el catálogo guardado la vez anterior.
  }
}

export async function cachedCatalog(branchId) {
  try {
    return (await cacheStore.get(`catalog:${branchId}`)) ?? null;
  } catch {
    return null;
  }
}

// Al cerrar sesión se borra el usuario y los catálogos; la cola pendiente se conserva.
export async function clearOfflineCache() {
  try {
    await cacheStore.clear();
  } catch {
    // Nada que borrar si el navegador no permite IndexedDB.
  }
}

// Última vez que se usó la herramienta en este equipo, para cerrar la sesión por inactividad sin conexión.
export async function saveLastActivity(time) {
  try {
    await cacheStore.set('lastActivityAt', time);
  } catch {
    // Sin IndexedDB tampoco se puede entrar sin conexión.
  }
}

export async function lastActivity() {
  try {
    return (await cacheStore.get('lastActivityAt')) ?? null;
  } catch {
    return null;
  }
}

// Cierre de sesión hecho sin conexión: se envía al servidor antes de volver a usar la sesión.
export async function setPendingLogout(pending) {
  try {
    await (pending ? cacheStore.set('pendingLogout', true) : cacheStore.delete('pendingLogout'));
  } catch {
    // Sin IndexedDB no se pudo entrar sin conexión, así que no hay sesión que reutilizar.
  }
}

export async function hasPendingLogout() {
  try {
    return (await cacheStore.get('pendingLogout')) === true;
  } catch {
    return false;
  }
}
