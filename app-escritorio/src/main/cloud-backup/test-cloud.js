import { GOOGLE } from './drive.js';

// Solo para las pruebas de punta a punta: VETCASTRO_NUBE_PRUEBA apunta a una nube de mentira local. Ahí el permiso no se
// cifra (Linux en el CI no tiene llavero) y Google acepta solo: abrir la dirección devuelve el código.
export function testCloud(env = process.env) {
  const url = env.VETCASTRO_NUBE_PRUEBA?.trim();
  if (!url) return null;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error('VETCASTRO_NUBE_PRUEBA solo acepta http://127.0.0.1:<puerto>');
  return {
    endpoints: { ...GOOGLE, authUrl: `${url}/auth`, tokenUrl: `${url}/token`, apiUrl: url },
    protection: { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() },
    openExternal: (target) => fetch(target),
    timing: { startDelayMs: 500, intervalMs: 1000, pauseMs: 100 },
  };
}
