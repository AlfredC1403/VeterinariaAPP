// Error que la pantalla puede mostrar tal cual: el mensaje ya viene en lenguaje simple.
// code dice qué pasó (por ejemplo, sesión cerrada) y field, junto a qué campo va el mensaje.
export class ApiError extends Error {
  constructor(message, { code = null, field = null } = {}) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

let onSessionClosed = null;

// Lo que hace la app cuando la capa de datos dice que la sesión ya no está abierta: volver a pedir usuario y clave.
export function handleSessionClosed(callback) {
  onSessionClosed = callback;
}

export async function call(name, args) {
  const response = await window.api.call(name, args);
  if (response.ok) return response.value;
  const error = new ApiError(response.message, { code: response.code, field: response.field });
  if (response.code === 'session_closed' || response.code === 'must_change_password') onSessionClosed?.(error);
  throw error;
}
