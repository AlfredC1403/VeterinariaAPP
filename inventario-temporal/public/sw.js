// El servidor reemplaza la versión y la lista al entregar este archivo (src/http/shell.js).
const VERSION = '__SHELL_VERSION__';
const FILES = ['__SHELL_FILES__'];
const CACHE = `shell-${VERSION}`;
const INDEX = '/index.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('shell-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Con conexión siempre se pide al servidor y se actualiza la copia; sin conexión, o si el servidor
// responde con error (502 de nginx con la app caída), se usa la copia.
// Las llamadas a /api/ no pasan por aquí: nunca se guardan en caché.
async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw error;
  }
  if (response.ok) {
    await cache.put(key, response.clone());
    return response;
  }
  return (await cache.match(key)) ?? response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, INDEX));
  } else if (FILES.includes(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname));
  }
});
