export class ApiError extends Error {
  constructor(message, { status = 0, code = 'error', fields = null, offline = false } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.offline = offline;
  }
}

const listeners = { unauthenticated: new Set(), userChanged: new Set(), connection: new Set() };

export function onApiEvent(name, listener) {
  listeners[name].add(listener);
}

function emit(name, value) {
  listeners[name].forEach((listener) => listener(value));
}

// Para las descargas, que no pasan por api(): una sesión vencida lleva a la pantalla de entrada con el mismo aviso.
export function notifySessionExpired() {
  emit('unauthenticated');
}

const GATEWAY_STATUSES = new Set([502, 503, 504]);

function offlineError() {
  emit('connection', false);
  return new ApiError('Sin conexión con el servidor. Lo escrito sigue en el formulario; volver a guardar cuando regrese el internet.', {
    offline: true,
  });
}

// AbortSignal.timeout no existe en navegadores anteriores a 2022.
function timeoutSignal(ms) {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

// Usuario con el que se abrió esta pestaña; el servidor rechaza la petición si la cookie es de otro.
let sessionUserId = null;

export function setApiUser(userId) {
  sessionUserId = userId ?? null;
}

// `userId` lo pasa la cola sin conexión: cada operación se sube a nombre de quien la registró.
// `timeoutMs` corta una petición que no responde para que no trabe la cola; cuenta como sin conexión.
export async function api(path, { method = 'GET', body, query, userId, timeoutMs } = {}) {
  const url = new URL(path, location.origin);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  }
  const expectedUser = userId ?? sessionUserId;
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (expectedUser) headers['X-User-Id'] = expectedUser;
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: timeoutMs ? timeoutSignal(timeoutMs) : undefined,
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
    // Solo si el usuario esperado era el de esta pestaña; una operación de otro usuario en la cola no cierra esta sesión.
    if (data?.code === 'user_changed' && !userId) emit('userChanged', data.error);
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
