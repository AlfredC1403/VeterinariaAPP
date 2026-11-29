import crypto from 'node:crypto';
import http from 'node:http';
import { CloudError, GOOGLE } from './drive.js';

const TIMEOUT_MS = 5 * 60 * 1000;
const DONE_PAGE =
  '<!doctype html><meta charset="utf-8"><title>Listo</title><p>Listo. Ya se puede cerrar esta ventana y volver al programa.</p>';
const FAILED_PAGE =
  '<!doctype html><meta charset="utf-8"><title>Sin permiso</title><p>No se dio el permiso. Volver al programa e intentar de nuevo.</p>';

const base64url = (bytes) => bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Pide el permiso a la cuenta de Google con el flujo para aplicaciones de escritorio: abre el navegador del sistema,
// Google vuelve a http://127.0.0.1:<puerto> con un código y ese código se cambia por el refresh token (con PKCE).
// signal deja de esperar el permiso y cierra el servidor local.
export async function authorize({
  clientId,
  clientSecret,
  openExternal,
  fetch = globalThis.fetch,
  endpoints = GOOGLE,
  timeoutMs = TIMEOUT_MS,
  signal = null,
}) {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  const state = base64url(crypto.randomBytes(16));
  let server;
  const code = await new Promise((resolve, reject) => {
    const onAbort = () => finish(signal.reason ?? new CloudError('cancelled', 'Se dejó de esperar el permiso'));
    const timer = setTimeout(() => finish(new CloudError('auth', 'Pasó el tiempo sin que se diera el permiso')), timeoutMs);
    const finish = (error, value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const ok = url.searchParams.get('state') === state && url.searchParams.get('code');
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' }).end(ok ? DONE_PAGE : FAILED_PAGE);
      if (ok) finish(null, url.searchParams.get('code'));
      else finish(new CloudError('auth', `Google no dio el permiso: ${url.searchParams.get('error') ?? 'respuesta sin código'}`));
    });
    server.on('error', (error) => finish(error));
    server.listen(0, '127.0.0.1', async () => {
      const redirectUri = `http://127.0.0.1:${server.address().port}`;
      server.redirectUri = redirectUri;
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: endpoints.scope ?? GOOGLE.scope,
        access_type: 'offline',
        prompt: 'consent',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      try {
        await openExternal(`${endpoints.authUrl}?${params}`);
      } catch (error) {
        finish(error);
      }
    });
  }).finally(() => server?.close());

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: server.redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });
  let response;
  try {
    response = await fetch(endpoints.tokenUrl, { method: 'POST', body, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new CloudError('network', `cambiar el código por el permiso: ${error?.cause?.code ?? error?.message}`);
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok || !json.refresh_token) {
    throw new CloudError('auth', `Google no entregó el permiso: HTTP ${response.status} ${json.error ?? ''}`.trim());
  }
  return json.refresh_token;
}
