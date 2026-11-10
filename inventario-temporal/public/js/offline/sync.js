import { api } from '../api.js';
import { QUEUE_ENDPOINTS, createSyncQueue, queueCounts } from '../shared/sync-queue.js';
import { cacheStore, queueStore } from './store.js';

export const SYNC_INTERVAL_MS = 30_000;

export const queue = createSyncQueue({
  store: queueStore,
  send: (item) => api(QUEUE_ENDPOINTS[item.kind], { method: 'POST', body: item.body }),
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
