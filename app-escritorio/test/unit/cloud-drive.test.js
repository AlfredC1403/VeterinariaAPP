import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudError, createDrive } from '../../src/main/cloud-backup/drive.js';

const account = { refreshToken: 'r', clientId: 'c', clientSecret: 's' };
const endpoints = { tokenUrl: 'http://drive.test/token', apiUrl: 'http://drive.test' };

function reset(code) {
  return Object.assign(new TypeError('fetch failed'), { cause: { code } });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// fails: cuántas veces seguidas falla cada método y dirección con una conexión cerrada antes de responder.
function fakeFetch({ fails = 1, code = 'ECONNRESET' } = {}) {
  const calls = [];
  const pending = new Map();
  const fetch = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: options.method });
    const key = `${options.method} ${path}`;
    const left = pending.has(key) ? pending.get(key) : fails;
    if (left > 0) {
      pending.set(key, left - 1);
      throw reset(code);
    }
    if (path === '/token') return jsonResponse({ access_token: 'a', expires_in: 3600 });
    if (options.method === 'POST' && path === '/drive/v3/files') return jsonResponse({ id: 'nueva' });
    if (path === '/drive/v3/files') return jsonResponse({ files: [] });
    return new Response(null, { status: 308, headers: { range: 'bytes=0-9' } });
  };
  return { fetch, calls };
}

for (const code of ['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']) {
  test(`una conexión cerrada (${code}) se repite una vez y la consulta sigue`, async () => {
    const { fetch, calls } = fakeFetch({ code });
    const drive = createDrive({ account, fetch, endpoints });
    assert.deepEqual(await drive.listFolder('carpeta'), []);
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/token', '/token', '/drive/v3/files', '/drive/v3/files'],
    );
  });
}

test('si la conexión vuelve a fallar se informa como error de red', async () => {
  const { fetch, calls } = fakeFetch({ fails: 2 });
  const drive = createDrive({ account, fetch, endpoints });
  await assert.rejects(drive.listFolder('carpeta'), (error) => {
    assert.ok(error instanceof CloudError);
    assert.equal(error.kind, 'network');
    assert.equal(error.message, 'renovar el permiso: ECONNRESET');
    return true;
  });
  assert.equal(calls.length, 2);
});

test('otros fallos de red no se repiten', async () => {
  const { fetch, calls } = fakeFetch({ code: 'ECONNREFUSED' });
  const drive = createDrive({ account, fetch, endpoints });
  await assert.rejects(drive.listFolder('carpeta'), { kind: 'network', message: 'renovar el permiso: ECONNREFUSED' });
  assert.equal(calls.length, 1);
});

test('crear una carpeta y subir un bloque no se repiten, para no duplicar nada', async () => {
  const { fetch, calls } = fakeFetch();
  const drive = createDrive({ account, fetch, endpoints });
  await assert.rejects(drive.ensureFolder('Respaldo'), { kind: 'network', message: 'crear la carpeta: ECONNRESET' });
  assert.equal(calls.filter((c) => c.method === 'POST' && c.path === '/drive/v3/files').length, 1);

  await assert.rejects(drive.uploadChunk('http://drive.test/session/1', Buffer.alloc(10), 0, 20), {
    kind: 'network',
    message: 'subir un bloque: ECONNRESET',
  });
  assert.equal(calls.filter((c) => c.path === '/session/1').length, 1);
});

test('cancelar no se confunde con una conexión cerrada', async () => {
  const calls = [];
  const fetch = async () => {
    calls.push(1);
    throw Object.assign(new Error('cancelado'), { name: 'AbortError' });
  };
  const drive = createDrive({ account, fetch, endpoints });
  await assert.rejects(drive.listFolder('carpeta'), { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

// script: respuestas en orden para cada "MÉTODO ruta"; un string es el código de una conexión cerrada.
function scriptedFetch(script) {
  const calls = [];
  const fetch = async (url, options) => {
    if (options.signal?.aborted) throw Object.assign(new Error('cancelado'), { name: 'AbortError' });
    const key = `${options.method} ${new URL(url).pathname}`;
    calls.push(key);
    const next = script[key]?.shift() ?? (() => jsonResponse({ access_token: 'a', expires_in: 3600 }));
    if (typeof next === 'string') throw reset(next);
    return next();
  };
  return { fetch, calls };
}

test('mandar a la papelera, empezar la subida y retomarla se repiten una vez', async () => {
  const { fetch, calls } = scriptedFetch({
    'PATCH /drive/v3/files/viejo': ['ECONNRESET', () => jsonResponse({ id: 'viejo' })],
    'POST /upload/drive/v3/files': [
      'ECONNRESET',
      () => new Response(null, { status: 200, headers: { location: 'http://drive.test/session/2' } }),
    ],
    'PUT /session/2': ['ECONNRESET', () => new Response(null, { status: 308, headers: { range: 'bytes=0-9' } })],
  });
  const drive = createDrive({ account, fetch, endpoints });
  await drive.trash('viejo');
  assert.equal(await drive.startUpload('carpeta', 'base.vcr', 20), 'http://drive.test/session/2');
  assert.deepEqual(await drive.uploadStatus('http://drive.test/session/2', 20), { offset: 10 });
  assert.deepEqual(calls, [
    'POST /token',
    'PATCH /drive/v3/files/viejo',
    'PATCH /drive/v3/files/viejo',
    'POST /upload/drive/v3/files',
    'POST /upload/drive/v3/files',
    'PUT /session/2',
    'PUT /session/2',
  ]);
});

test('una conexión cerrada antes y después de renovar el permiso por un 401 se repite en cada intento', async () => {
  const { fetch, calls } = scriptedFetch({
    'GET /drive/v3/files': ['ECONNRESET', () => jsonResponse({}, 401), 'ECONNRESET', () => jsonResponse({ files: [] })],
  });
  const drive = createDrive({ account, fetch, endpoints });
  assert.deepEqual(await drive.listFolder('carpeta'), []);
  assert.deepEqual(calls, [
    'POST /token',
    'GET /drive/v3/files',
    'GET /drive/v3/files',
    'POST /token',
    'GET /drive/v3/files',
    'GET /drive/v3/files',
  ]);
});

test('cancelar mientras falla la conexión termina en cancelación, no en error de red', async () => {
  const controller = new AbortController();
  const { fetch, calls } = scriptedFetch({});
  const drive = createDrive({
    account,
    endpoints,
    signal: controller.signal,
    fetch: async (url, options) => {
      if (new URL(url).pathname === '/drive/v3/files' && !options.signal.aborted) {
        controller.abort();
        throw reset('ECONNRESET');
      }
      return fetch(url, options);
    },
  });
  await assert.rejects(drive.listFolder('carpeta'), { name: 'AbortError' });
  assert.deepEqual(calls, ['POST /token']);
});
