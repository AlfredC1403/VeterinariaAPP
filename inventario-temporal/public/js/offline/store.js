// Excepción a RD-31: Moises pidió guardar lo registrado sin conexión en el navegador (IndexedDB), no en una base local; si se borran los datos del navegador se pierde lo pendiente.
const DB_NAME = 'inventario';
const DB_VERSION = 1;
const QUEUE = 'queue';
const CACHE = 'cache';

let opening = null;

function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function open() {
  if (!opening) {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(CACHE)) db.createObjectStore(CACHE);
    };
    opening = promisify(request).catch((error) => {
      opening = null;
      throw error;
    });
  }
  return opening;
}

async function run(storeName, mode, work) {
  const db = await open();
  const tx = db.transaction(storeName, mode);
  // Una escritura cuenta como guardada cuando la transacción termina, no cuando responde la petición.
  const committed = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  const result = await promisify(work(tx.objectStore(storeName)));
  if (mode === 'readwrite') await committed;
  else committed.catch(() => {});
  return result;
}

export const queueStore = {
  all: () => run(QUEUE, 'readonly', (store) => store.getAll()),
  put: (item) => run(QUEUE, 'readwrite', (store) => store.put(item)),
  delete: (id) => run(QUEUE, 'readwrite', (store) => store.delete(id)),
};

// Datos para abrir la app sin conexión: el usuario (`me`), el catálogo de cada sucursal,
// la hora del último uso y si quedó un cierre de sesión por enviar.
export const cacheStore = {
  get: (key) => run(CACHE, 'readonly', (store) => store.get(key)),
  set: (key, value) => run(CACHE, 'readwrite', (store) => store.put(value, key)),
  delete: (key) => run(CACHE, 'readwrite', (store) => store.delete(key)),
  clear: () => run(CACHE, 'readwrite', (store) => store.clear()),
};
