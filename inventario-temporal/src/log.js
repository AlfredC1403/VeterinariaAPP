// Una línea JSON por evento; systemd la guarda en journald.
export function logEvent(level, message, detail = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...detail });
  if (level === 'error') console.error(line);
  else if (process.env.NODE_ENV !== 'test') console.log(line);
}
