import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
// Cliente mínimo de Google Drive (API v3) para el respaldo: carpetas, subida reanudable, verificación y papelera.
// El permiso drive.file solo deja ver los archivos que creó esta app, no el resto de la cuenta.
export const GOOGLE = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  apiUrl: 'https://www.googleapis.com',
  scope: 'https://www.googleapis.com/auth/drive.file',
};

const FOLDER = 'application/vnd.google-apps.folder';
const FILE_FIELDS = 'id,name,size,md5Checksum,createdTime,trashed,mimeType';

// kind dice qué hacer: network y server se reintentan pronto; auth (permiso vencido o quitado) y quota (cuenta llena)
// esperan horas; missing-folder vuelve a crear la carpeta; session-expired empieza el archivo de nuevo.
export class CloudError extends Error {
  constructor(kind, message, { status = null } = {}) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

function escapeQuery(value) {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function errorFrom(response, context) {
  const text = await response.text().catch(() => '');
  let reason = '';
  try {
    const body = JSON.parse(text);
    reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? body.error ?? '';
  } catch {
    reason = text.slice(0, 200);
  }
  const message = `${context}: HTTP ${response.status} ${reason}`.trim();
  const { status } = response;
  if (status === 401 || reason === 'invalid_grant') return new CloudError('auth', message, { status });
  if (status === 403 && /quota|storage/i.test(String(reason))) return new CloudError('quota', message, { status });
  if (status === 429 || status >= 500 || (status === 403 && /rate/i.test(String(reason))))
    return new CloudError('server', message, { status });
  return new CloudError('unexpected', message, { status });
}

const STALE_CONNECTION = new Set(['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']);

export function createDrive({ account, fetch = globalThis.fetch, endpoints = GOOGLE, now = () => Date.now(), signal = null }) {
  let token = null;

  // Una conexión cerrada se repite una vez: la consulta pudo llegar, pero repetirla no cambia nada (a lo sumo deja una sesión de subida que caduca sola).
  // No se repiten crear una carpeta (quedaría duplicada) ni un bloque de la subida (el uploader pregunta hasta dónde llegó).
  async function send(url, options, context, { retryStale = true } = {}) {
    try {
      return await fetch(url, { ...options, signal });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      const code = error?.cause?.code;
      if (retryStale && STALE_CONNECTION.has(code)) return send(url, options, context, { retryStale: false });
      throw new CloudError('network', `${context}: ${code ?? error?.message ?? error}`);
    }
  }

  async function accessToken() {
    if (token && token.expiresAt - 60_000 > now()) return token.value;
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: account.refreshToken,
      client_id: account.clientId,
      client_secret: account.clientSecret,
    });
    const response = await send(endpoints.tokenUrl, { method: 'POST', body }, 'renovar el permiso');
    if (!response.ok) {
      const error = await errorFrom(response, 'renovar el permiso');
      // Google responde 400 invalid_grant cuando el permiso venció o se quitó.
      throw response.status === 400 && error.kind === 'unexpected' ? new CloudError('auth', error.message, { status: 400 }) : error;
    }
    const json = await response.json();
    token = { value: json.access_token, expiresAt: now() + (json.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  // Con 401 renueva el permiso una vez y repite.
  async function request(url, { method = 'GET', headers = {}, body, context, retryStale = true }, retried = false) {
    const response = await send(url, { method, body, headers: { ...headers, authorization: `Bearer ${await accessToken()}` } }, context, {
      retryStale,
    });
    if (response.status === 401 && !retried) {
      token = null;
      return request(url, { method, headers, body, context, retryStale }, true);
    }
    return response;
  }

  async function json(url, options) {
    const response = await request(url, options);
    if (!response.ok) throw await errorFrom(response, options.context);
    return response.json();
  }

  const files = (path = '', params = {}) => `${endpoints.apiUrl}/drive/v3/files${path}?${new URLSearchParams(params)}`;

  async function list(q) {
    const found = [];
    let pageToken;
    do {
      const params = { q, fields: `nextPageToken,files(${FILE_FIELDS})`, pageSize: '1000', spaces: 'drive' };
      if (pageToken) params.pageToken = pageToken;
      const page = await json(files('', params), { context: 'listar la carpeta' });
      found.push(...page.files);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return found;
  }

  return {
    async findFolder(name, parentId = null) {
      const parent = parentId ? ` and '${escapeQuery(parentId)}' in parents` : '';
      const [existing] = await list(`name = '${escapeQuery(name)}' and mimeType = '${FOLDER}' and trashed = false${parent}`);
      return existing ?? null;
    },

    async ensureFolder(name, parentId = null) {
      const existing = await this.findFolder(name, parentId);
      if (existing) return existing.id;
      const created = await json(files('', { fields: 'id' }), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, mimeType: FOLDER, ...(parentId ? { parents: [parentId] } : {}) }),
        context: 'crear la carpeta',
        retryStale: false,
      });
      return created.id;
    },

    // Una carpeta borrada a mano queda en la papelera o ya no existe.
    async folderExists(id) {
      const response = await request(files(`/${encodeURIComponent(id)}`, { fields: 'id,trashed' }), { context: 'revisar la carpeta' });
      if (response.status === 404) return false;
      if (!response.ok) throw await errorFrom(response, 'revisar la carpeta');
      return !(await response.json()).trashed;
    },

    listFolder(folderId) {
      return list(`'${escapeQuery(folderId)}' in parents and trashed = false`);
    },

    async findFile(folderId, name) {
      const [found] = await list(`name = '${escapeQuery(name)}' and '${escapeQuery(folderId)}' in parents and trashed = false`);
      return found ?? null;
    },

    getFile(id) {
      return json(files(`/${encodeURIComponent(id)}`, { fields: FILE_FIELDS }), { context: 'confirmar el archivo' });
    },

    // Para los scripts de Moises: baja el archivo completo a outFile.
    async download(id, outFile) {
      const response = await request(files(`/${encodeURIComponent(id)}`, { alt: 'media' }), { context: 'descargar' });
      if (!response.ok) throw await errorFrom(response, 'descargar');
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(outFile));
    },

    async trash(id) {
      await json(files(`/${encodeURIComponent(id)}`, { fields: 'id' }), {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
        context: 'mandar a la papelera',
      });
    },

    async startUpload(folderId, name, size) {
      const url = `${endpoints.apiUrl}/upload/drive/v3/files?uploadType=resumable&fields=id`;
      const response = await request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size) },
        body: JSON.stringify({ name, parents: [folderId], mimeType: 'application/octet-stream' }),
        context: 'empezar la subida',
      });
      if (response.status === 404) throw new CloudError('missing-folder', `La carpeta ${folderId} ya no existe`, { status: 404 });
      if (!response.ok) throw await errorFrom(response, 'empezar la subida');
      const location = response.headers.get('location');
      if (!location) throw new CloudError('unexpected', 'La nube no devolvió la dirección de subida');
      return location;
    },

    // Cuánto ya confirmó la nube de una subida empezada: { offset } o { file } si ya terminó.
    async uploadStatus(session, size) {
      const response = await request(session, {
        method: 'PUT',
        headers: { 'content-range': `bytes */${size}` },
        context: 'retomar la subida',
      });
      return uploadResult(response, 'retomar la subida');
    },

    async uploadChunk(session, chunk, offset, size) {
      const response = await request(session, {
        method: 'PUT',
        headers: { 'content-range': `bytes ${offset}-${offset + chunk.length - 1}/${size}`, 'content-length': String(chunk.length) },
        body: chunk,
        context: 'subir un bloque',
        retryStale: false,
      });
      return uploadResult(response, 'subir un bloque');
    },
  };
}

async function uploadResult(response, context) {
  if (response.status === 308) {
    const range = response.headers.get('range');
    return { offset: range ? Number(range.split('-')[1]) + 1 : 0 };
  }
  if (response.status === 200 || response.status === 201) return { file: await response.json() };
  if (response.status === 404 || response.status === 410) {
    throw new CloudError('session-expired', `${context}: la nube ya no acepta retomar (HTTP ${response.status})`, {
      status: response.status,
    });
  }
  throw await errorFrom(response, context);
}
