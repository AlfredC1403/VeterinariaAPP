import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorize } from '../../src/main/cloud-backup/oauth.js';

const endpoints = { authUrl: 'https://cuentas.ejemplo/auth', tokenUrl: 'https://cuentas.ejemplo/token', scope: 'drive.file' };

// Lo que haría el navegador: vuelve a la dirección local con los parámetros que diga `back`.
const browser = (back) => async (url) => {
  const params = new URL(url).searchParams;
  const target = new URL(params.get('redirect_uri'));
  for (const [key, value] of Object.entries(back(params))) target.searchParams.set(key, value);
  setImmediate(() => globalThis.fetch(target).catch(() => {}));
};
const tokenFetch = (status, json) => async () => ({ ok: status === 200, status, json: async () => json });

test('con el permiso aceptado cambia el código por el refresh token, con PKCE', async () => {
  let sent;
  const token = await authorize({
    clientId: 'cliente',
    clientSecret: 'secreto',
    endpoints,
    openExternal: browser((p) => {
      assert.equal(p.get('code_challenge_method'), 'S256');
      assert.equal(p.get('access_type'), 'offline');
      return { code: 'codigo', state: p.get('state') };
    }),
    fetch: async (url, { body }) => {
      sent = body;
      return { ok: true, status: 200, json: async () => ({ refresh_token: 'permiso' }) };
    },
  });
  assert.equal(token, 'permiso');
  assert.equal(sent.get('code'), 'codigo');
  assert.ok(sent.get('code_verifier').length >= 43);
});

test('una respuesta con otro state o sin código no da permiso', async () => {
  await assert.rejects(
    authorize({
      clientId: 'c',
      clientSecret: 's',
      endpoints,
      openExternal: browser(() => ({ code: 'x', state: 'otro' })),
      fetch: tokenFetch(200, {}),
    }),
    (error) => error.kind === 'auth',
  );
  await assert.rejects(
    authorize({
      clientId: 'c',
      clientSecret: 's',
      endpoints,
      openExternal: browser((p) => ({ state: p.get('state'), error: 'access_denied' })),
    }),
    /access_denied/,
  );
});

test('sin respuesta del navegador a tiempo, o si no se puede abrir, falla sin quedarse esperando', async () => {
  await assert.rejects(
    authorize({ clientId: 'c', clientSecret: 's', endpoints, openExternal: async () => {}, timeoutMs: 50 }),
    /Pasó el tiempo/,
  );
  await assert.rejects(
    authorize({ clientId: 'c', clientSecret: 's', endpoints, openExternal: async () => Promise.reject(new Error('sin navegador')) }),
    /sin navegador/,
  );
});

test('si Google no entrega el refresh token o no responde, el error lo dice', async () => {
  const accept = browser((p) => ({ code: 'codigo', state: p.get('state') }));
  await assert.rejects(
    authorize({ clientId: 'c', clientSecret: 's', endpoints, openExternal: accept, fetch: tokenFetch(400, { error: 'invalid_client' }) }),
    (error) => error.kind === 'auth' && /HTTP 400 invalid_client/.test(error.message),
  );
  await assert.rejects(
    authorize({
      clientId: 'c',
      clientSecret: 's',
      endpoints,
      openExternal: accept,
      fetch: async () => Promise.reject(Object.assign(new Error('fallo'), { cause: { code: 'ENOTFOUND' } })),
    }),
    (error) => error.kind === 'network' && /ENOTFOUND/.test(error.message),
  );
});

test('cancelar mientras se espera el permiso cierra el servidor local y no pide el permiso', async () => {
  const controller = new AbortController();
  let redirectUri;
  let fetched = false;
  const pending = authorize({
    clientId: 'c',
    clientSecret: 's',
    endpoints,
    signal: controller.signal,
    openExternal: async (url) => {
      redirectUri = new URL(url).searchParams.get('redirect_uri');
      setImmediate(() => controller.abort());
    },
    fetch: async () => {
      fetched = true;
      return { ok: true, status: 200, json: async () => ({ refresh_token: 'x' }) };
    },
  });
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(fetched, false);
  // El servidor local ya no atiende: el navegador no puede volver con un código.
  await assert.rejects(globalThis.fetch(`${redirectUri}/?code=x`));
  const already = new AbortController();
  already.abort();
  await assert.rejects(authorize({ clientId: 'c', clientSecret: 's', endpoints, signal: already.signal, openExternal: async () => {} }));
});
