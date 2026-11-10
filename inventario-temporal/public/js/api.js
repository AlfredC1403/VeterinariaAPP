export class ApiError extends Error {
  constructor(message, { status = 0, code = 'error', fields = null, offline = false } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.offline = offline;
  }
}

const listeners = { unauthenticated: new Set(), connection: new Set() };

export function onApiEvent(name, listener) {
  listeners[name].add(listener);
}

function emit(name, value) {
  listeners[name].forEach((listener) => listener(value));
}

const GATEWAY_STATUSES = new Set([502, 503, 504]);

function offlineError() {
  emit('connection', false);
  return new ApiError('Sin conexión con el servidor. Lo escrito sigue en el formulario; volver a guardar cuando regrese el internet.', {
    offline: true,
  });
}

export async function api(path, { method = 'GET', body, query } = {}) {
  const url = new URL(path, location.origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  }
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw offlineError();
  }
  // Con el servidor caído, nginx responde 502, 503 o 504: para la app es lo mismo que no tener conexión.
  if (GATEWAY_STATUSES.has(response.status)) throw offlineError();
  emit('connection', true);
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/api/auth/login') emit('unauthenticated', data?.error);
    throw new ApiError(data?.error ?? 'No se pudo completar la acción. Volver a intentar en un momento.', {
      status: response.status,
      code: data?.code,
      fields: data?.fields ?? null,
    });
  }
  return data;
}

export function newOperationId() {
  return crypto.randomUUID();
}
