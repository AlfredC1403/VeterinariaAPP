import { ApiError, call } from './api.js';
import { toast } from './ui/toast.js';

export const UNEXPECTED_SCREEN_MESSAGE = 'Algo falló en esta pantalla. Se puede seguir trabajando; si se repite, avisar a soporte técnico.';

// Manda el detalle técnico al log (RD-35). Si ni eso funciona, no hay nada más que hacer desde la pantalla.
export function reportError(error) {
  call('errors.report', {
    screen: location.hash || null,
    message: error?.message ?? String(error),
    stack: error?.stack ?? null,
  }).catch(() => {});
}

// Muestra a la persona un mensaje simple. Un ApiError ya trae el texto para ella; lo demás va al log.
export function showError(error) {
  if (error instanceof ApiError) {
    toast(error.message, { type: 'error', key: 'error' });
    return;
  }
  reportError(error);
  toast(UNEXPECTED_SCREEN_MESSAGE, { type: 'error', key: 'error' });
}

export function installErrorHandlers() {
  window.addEventListener('error', (event) => showError(event.error ?? new Error(event.message)));
  window.addEventListener('unhandledrejection', (event) => showError(event.reason));
}
