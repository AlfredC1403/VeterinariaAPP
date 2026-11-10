// Cierre de sesión por inactividad (RD-37) cuando el servidor no puede decidirlo porque no hay conexión.
// Sin hora de último uso guardada se toma como vencida.
export function idleExpired(lastActivityAt, idleMinutes, now = Date.now()) {
  if (!Number.isFinite(lastActivityAt) || !(idleMinutes > 0)) return true;
  return now - lastActivityAt > idleMinutes * 60_000;
}
