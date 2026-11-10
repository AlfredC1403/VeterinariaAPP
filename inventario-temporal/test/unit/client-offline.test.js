import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const realFetch = globalThis.fetch;
let api;
let onApiEvent;

before(async () => {
  globalThis.location = { origin: 'http://inventario.test' };
  ({ api, onApiEvent } = await import('../../public/js/api.js'));
});

after(() => {
  globalThis.fetch = realFetch;
  delete globalThis.location;
});

const respond = (status, body) => async () => new Response(body, { status, headers: { 'Content-Type': 'text/html' } });

test('un 502, 503 o 504 de nginx cuenta como sin conexión, igual que una red caída', async () => {
  const events = [];
  onApiEvent('connection', (online) => events.push(online));
  for (const status of [502, 503, 504]) {
    globalThis.fetch = respond(status, '<html>502 Bad Gateway</html>');
    await assert.rejects(api('/api/inventory'), (error) => error.offline === true && /Sin conexión/.test(error.message), String(status));
  }
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(api('/api/inventory'), (error) => error.offline === true);
  globalThis.fetch = async () => Response.json({ error: 'No se pudo completar la acción.' }, { status: 500 });
  await assert.rejects(api('/api/inventory'), (error) => error.offline === false && error.status === 500);
  assert.deepEqual(events, [false, false, false, false, true]);
});

// Carga public/sw.js con caché y red simuladas y devuelve lo que responde a una navegación.
async function serviceWorker() {
  const source = (await readFile(new URL('../../public/sw.js', import.meta.url), 'utf8'))
    .replace("'__SHELL_VERSION__'", '"v1"')
    .replace("['__SHELL_FILES__']", '["/index.html","/js/main.js"]');
  const stored = new Map();
  const cache = {
    put: async (key, response) => void stored.set(key, await response.text()),
    match: async (key) => (stored.has(key) ? new Response(stored.get(key)) : undefined),
  };
  const listeners = {};
  const context = {
    URL,
    caches: { open: async () => cache },
    fetch: null,
    self: { location: { origin: 'http://inventario.test' }, addEventListener: (type, fn) => (listeners[type] = fn) },
  };
  vm.runInNewContext(source, context);
  return {
    stored,
    setNetwork: (fn) => (context.fetch = fn),
    request(path, mode = 'navigate') {
      let result;
      listeners.fetch({ request: { method: 'GET', url: `http://inventario.test${path}`, mode }, respondWith: (p) => (result = p) });
      return result;
    },
  };
}

test('el service worker abre la copia guardada si el servidor responde 502 o no hay red', async () => {
  const sw = await serviceWorker();
  sw.setNetwork(async () => new Response('app'));
  assert.equal(await (await sw.request('/')).text(), 'app');
  assert.equal(sw.stored.get('/index.html'), 'app');
  sw.setNetwork(async () => new Response('502 Bad Gateway', { status: 502 }));
  assert.equal(await (await sw.request('/')).text(), 'app');
  sw.setNetwork(async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(await (await sw.request('/')).text(), 'app');
  await assert.rejects(sw.request('/js/main.js', 'no-cors'), TypeError);
  sw.setNetwork(async () => new Response('caído', { status: 503 }));
  assert.equal((await sw.request('/js/main.js', 'no-cors')).status, 503);
});
