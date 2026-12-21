import fs from 'node:fs';
import path from 'node:path';
import { UNEXPECTED_MESSAGE } from '../renderer/js/shared/messages.js';

const MAX_TEXT = 4000;
export const FALLBACK_LOG = 'errores.log';
// Con la base ocupada por otra conexión, el error va a errores.log en vez de esperar busy_timeout: la pantalla ya
// esperó a la operación que falló y no debe esperar otra vez para ver el mensaje.
export const ERROR_LOG_BUSY_TIMEOUT_MS = 250;

// Error cuyo mensaje es para la persona que usa la app: explica qué pasó y qué hacer (RD-22).
// code le dice a la pantalla qué hacer (por ejemplo, volver a iniciar sesión) y field, junto a qué campo va el mensaje.
export class UserError extends Error {
  constructor(message, { code = null, field = null } = {}) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

export { UNEXPECTED_MESSAGE };

function clip(text) {
  if (text === null || text === undefined) return null;
  const value = String(text);
  return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
}

// Guarda el error en error_log. Sin base, o si no responde, lo agrega a errores.log en la carpeta de datos.
export function createErrorLog({ getDb, dataDir, now = () => new Date() }) {
  return function logError({ source, screen = null, userId = null, error }) {
    const message = clip(error?.message ?? error) || 'Error sin mensaje';
    const detail = clip(error?.stack ?? null);
    const occurredAt = now().toISOString();
    try {
      const db = getDb();
      if (!db) throw new Error('La base no está abierta');
      const busyTimeout = db.pragma('busy_timeout', { simple: true });
      db.pragma(`busy_timeout = ${Math.min(busyTimeout, ERROR_LOG_BUSY_TIMEOUT_MS)}`);
      try {
        db.prepare('INSERT INTO error_log (occurred_at, user_id, screen, source, message, detail) VALUES (?, ?, ?, ?, ?, ?)').run(
          occurredAt,
          userId,
          clip(screen),
          source,
          message,
          detail,
        );
      } finally {
        db.pragma(`busy_timeout = ${busyTimeout}`);
      }
    } catch (dbError) {
      const line = JSON.stringify({ occurredAt, source, screen, message, detail, logError: dbError.message });
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.appendFileSync(path.join(dataDir, FALLBACK_LOG), `${line}\n`);
      } catch {
        console.error(line);
      }
    }
  };
}

function failure(error, { logError, screen, userId }) {
  if (error instanceof UserError) return { ok: false, message: error.message, code: error.code, field: error.field };
  logError({ source: 'main', screen, userId, error });
  return { ok: false, message: UNEXPECTED_MESSAGE, code: null, field: null };
}

// Respuesta de la capa de datos a la pantalla: nunca lleva el detalle técnico (RD-22).
// Una función asíncrona (como la que revisa una clave) devuelve una promesa con la misma forma.
export function toResponse(run, { logError, screen, userId = null }) {
  try {
    const value = run();
    if (value instanceof Promise) {
      return value.then(
        (resolved) => ({ ok: true, value: resolved }),
        (error) => failure(error, { logError, screen, userId }),
      );
    }
    return { ok: true, value };
  } catch (error) {
    return failure(error, { logError, screen, userId });
  }
}
