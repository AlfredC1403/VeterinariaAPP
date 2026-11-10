import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from '../../public/js/shared/constants.js';

export class HttpError extends Error {
  constructor(status, message, { code = 'error', fields } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

const MAX_BODY_BYTES = 100_000;

export async function readJson(req) {
  const type = req.headers['content-type'] ?? '';
  if (!type.startsWith('application/json')) {
    throw new HttpError(415, 'La petición tiene que enviarse como JSON.', { code: 'unsupported_media_type' });
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Los datos enviados son demasiado grandes.');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw new HttpError(400, 'Los datos enviados no son válidos.');
  }
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // Una cookie mal codificada se ignora; sin sesión, la petición responde 401.
    }
  }
  return cookies;
}

export function serializeCookie(name, value, { maxAge, secure, httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Strict'];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

export function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

export function sendCsv(res, filename, csv) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  // BOM para que Excel en Windows abra los acentos bien.
  res.end('﻿' + csv);
}

export function createRouter() {
  const routes = [];
  const add = (method) => (path, handler) => {
    const keys = [];
    const pattern = new RegExp(
      '^' +
        path.replace(/:(\w+)/g, (_, key) => {
          keys.push(key);
          return '([^/]+)';
        }) +
        '$',
    );
    routes.push({ method, pattern, keys, handler });
  };
  return {
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    match(method, pathname) {
      let pathMatched = false;
      for (const route of routes) {
        const m = route.pattern.exec(pathname);
        if (!m) continue;
        pathMatched = true;
        if (route.method !== method) continue;
        const params = {};
        try {
          route.keys.forEach((key, i) => (params[key] = decodeURIComponent(m[i + 1])));
        } catch {
          return { handler: null, pathMatched: false };
        }
        return { handler: route.handler, params };
      }
      return { handler: null, pathMatched };
    },
  };
}

export function parsePage(query) {
  const pageSize = PAGE_SIZES.includes(Number(query.get('pageSize'))) ? Number(query.get('pageSize')) : DEFAULT_PAGE_SIZE;
  const page = Math.max(1, Math.min(100_000, Number.parseInt(query.get('page') ?? '1', 10) || 1));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function pageResult(rows, total, { page, pageSize }) {
  return { items: rows, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
}
