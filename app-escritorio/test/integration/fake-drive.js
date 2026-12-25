import crypto from 'node:crypto';
import http from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { CHUNK_BYTES } from '../../src/main/cloud-backup/uploader.js';

const FOLDER = 'application/vnd.google-apps.folder';

// Google Drive de mentira para las pruebas: lo justo de la API v3 que usa el respaldo, con controles para cortar la red,
// llenar la cuenta, vencer el permiso o borrar una carpeta a mano.
export async function startFakeDrive(t) {
  const drive = {
    files: new Map(),
    sessions: new Map(),
    tokens: new Set(),
    requests: [],
    down: false,
    full: false,
    revoked: false,
    // Corta la conexión cuando una subida llega a este total de bytes recibidos (una vez).
    cutAt: null,
    received: 0,
    // Daños que la nube le hace a las próximas subidas, uno por archivo: 'byte' cambia un byte, 'short' pierde el último.
    damage: [],
    // Espera antes de aceptar cada bloque, como una red lenta.
    chunkDelayMs: 0,
    nextId: 1,
    authCodes: new Set(),
    holdConsent: false,
  };
  const sockets = new Set();

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const id = () => `id${drive.nextId++}`;
  const publicFile = (f) => ({
    id: f.id,
    name: f.name,
    size: f.mimeType === FOLDER ? undefined : String(f.data.length),
    md5Checksum: f.mimeType === FOLDER ? undefined : crypto.createHash('md5').update(f.data).digest('hex'),
    createdTime: f.createdTime,
    trashed: f.trashed,
    mimeType: f.mimeType,
  });

  function matches(f, q) {
    const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q);
    if (name && f.name !== name[1].replace(/\\(.)/g, '$1')) return false;
    if (q.includes(`mimeType = '${FOLDER}'`) && f.mimeType !== FOLDER) return false;
    const parent = /'([^']+)' in parents/.exec(q);
    if (parent && !f.parents.includes(parent[1])) return false;
    if (/trashed = false/.test(q) && f.trashed) return false;
    return true;
  }

  function damaged(data) {
    const kind = drive.damage.shift();
    if (kind === 'short') return data.subarray(0, -1);
    if (kind !== 'byte') return data;
    const copy = Buffer.from(data);
    copy[copy.length >> 1] ^= 0xff;
    return copy;
  }

  function finish(session) {
    const file = {
      id: id(),
      name: session.name,
      parents: session.parents,
      data: damaged(Buffer.concat(session.chunks)),
      mimeType: 'application/octet-stream',
      trashed: false,
      createdTime: new Date().toISOString(),
    };
    drive.files.set(file.id, file);
    session.done = file.id;
    return file;
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    const url = new URL(req.url, 'http://localhost');
    const entry = { method: req.method, path: url.pathname, at: Date.now(), bytes: 0 };
    drive.requests.push(entry);
    if (drive.down) {
      req.socket.destroy();
      return;
    }
    const session = url.pathname.startsWith('/session/') ? drive.sessions.get(url.pathname.slice(9)) : null;
    let cut = false;
    for await (const chunk of req) {
      chunks.push(chunk);
      if (session && drive.cutAt !== null && drive.received + Buffer.concat(chunks).length >= drive.cutAt) cut = true;
    }
    const body = Buffer.concat(chunks);
    entry.bytes = body.length;

    // Lo que hace Google al aceptar el permiso en el navegador: vuelve a la dirección local con un código.
    // Con holdConsent la página de permiso queda abierta sin que nadie la acepte.
    if (url.pathname === '/auth' && drive.holdConsent) return send(res, 200, {});
    if (url.pathname === '/auth') {
      const code = `codigo-${crypto.randomUUID()}`;
      drive.authCodes.add(code);
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(body.toString());
      if (form.get('grant_type') === 'authorization_code') {
        if (!drive.authCodes.has(form.get('code')) || !form.get('code_verifier')) return send(res, 400, { error: 'invalid_grant' });
        return send(res, 200, { access_token: 'acceso-1', refresh_token: 'permiso-1', expires_in: 3600 });
      }
      if (drive.revoked || form.get('refresh_token') !== 'permiso-1') return send(res, 400, { error: 'invalid_grant' });
      const token = `acceso-${crypto.randomUUID()}`;
      drive.tokens.add(token);
      return send(res, 200, { access_token: token, expires_in: 3600 });
    }
    const auth = (req.headers.authorization ?? '').replace('Bearer ', '');
    if (drive.revoked || !drive.tokens.has(auth)) return send(res, 401, { error: { errors: [{ reason: 'authError' }] } });

    if (session !== null && url.pathname.startsWith('/session/')) {
      if (!session || session.expired) return send(res, 404, { error: { errors: [{ reason: 'notFound' }] } });
      const range = req.headers['content-range'];
      const have = () => session.chunks.reduce((sum, c) => sum + c.length, 0);
      if (session.done) return send(res, 200, { id: session.done });
      if (range.startsWith('bytes */')) {
        return have() ? send(res, 308, undefined, { range: `bytes=0-${have() - 1}` }) : send(res, 308);
      }
      const [, start] = /bytes (\d+)-(\d+)\/(\d+)/.exec(range).map(Number);
      if (drive.chunkDelayMs) await wait(drive.chunkDelayMs);
      if (start !== have()) return send(res, 400, { error: 'offset' });
      if (cut) {
        // La nube guarda lo que llegó en bloques completos de 256 KiB y se corta la conexión.
        const keep = Math.floor((drive.cutAt - drive.received) / CHUNK_BYTES) * CHUNK_BYTES;
        if (keep > 0) session.chunks.push(body.subarray(0, keep));
        drive.received += keep;
        drive.cutAt = null;
        req.socket.destroy();
        return;
      }
      session.chunks.push(body);
      drive.received += body.length;
      if (have() >= session.size) {
        finish(session);
        return send(res, 200, { id: session.done });
      }
      return send(res, 308, undefined, { range: `bytes=0-${have() - 1}` });
    }

    if (url.pathname === '/upload/drive/v3/files' && req.method === 'POST') {
      const meta = JSON.parse(body.toString());
      const parent = drive.files.get(meta.parents[0]);
      if (!parent || parent.trashed) return send(res, 404, { error: { errors: [{ reason: 'notFound' }] } });
      if (drive.full) return send(res, 403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } });
      const sessionId = crypto.randomUUID();
      drive.sessions.set(sessionId, {
        name: meta.name,
        parents: meta.parents,
        size: Number(req.headers['x-upload-content-length']),
        chunks: [],
      });
      return send(res, 200, {}, { location: `${drive.url}/session/${sessionId}` });
    }

    const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (fileMatch) {
      const file = drive.files.get(decodeURIComponent(fileMatch[1]));
      if (!file) return send(res, 404, { error: { errors: [{ reason: 'notFound' }] } });
      if (req.method === 'PATCH') file.trashed = JSON.parse(body.toString()).trashed;
      if (url.searchParams.get('alt') === 'media') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(file.data);
      }
      return send(res, 200, publicFile(file));
    }
    if (url.pathname === '/drive/v3/files' && req.method === 'GET') {
      const q = url.searchParams.get('q');
      return send(res, 200, { files: [...drive.files.values()].filter((f) => matches(f, q)).map(publicFile) });
    }
    if (url.pathname === '/drive/v3/files' && req.method === 'POST') {
      const meta = JSON.parse(body.toString());
      const folder = {
        id: id(),
        name: meta.name,
        parents: meta.parents ?? ['root'],
        mimeType: meta.mimeType,
        trashed: false,
        data: Buffer.alloc(0),
      };
      drive.files.set(folder.id, folder);
      return send(res, 200, { id: folder.id });
    }
    send(res, 404, { error: 'ruta' });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  drive.url = `http://127.0.0.1:${server.address().port}`;
  drive.endpoints = { authUrl: `${drive.url}/auth`, tokenUrl: `${drive.url}/token`, apiUrl: drive.url, scope: 'drive.file' };
  t.after(
    () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(resolve);
      }),
  );

  drive.folder = (name) => [...drive.files.values()].find((f) => f.mimeType === FOLDER && f.name.startsWith(name) && !f.trashed);
  drive.filesIn = (folderId) =>
    [...drive.files.values()]
      .filter((f) => f.parents.includes(folderId) && !f.trashed)
      .map((f) => f.name)
      .sort();
  drive.deleteFolder = (folderId) => {
    drive.files.get(folderId).trashed = true;
  };
  drive.expireSessions = () => {
    for (const s of drive.sessions.values()) s.expired = true;
  };
  drive.consent = (authUrl) => fetch(authUrl);
  return drive;
}
