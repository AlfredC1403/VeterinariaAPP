import { getSettings, setTheme } from './settings.js';
import { toResponse } from './errors.js';

function text(value) {
  return typeof value === 'string' ? value : null;
}

// Funciones que la pantalla puede pedir al proceso principal. Cada una valida sus datos (RD-32).
export function createApi({ db, version, logError }) {
  const handlers = {
    'app.info': () => ({ version }),
    'settings.get': () => getSettings(db),
    'settings.setTheme': (args) => setTheme(db, args?.theme),
    // Errores de la pantalla: el detalle va al log y la pantalla muestra un mensaje simple (RD-35).
    'errors.report': (args) => {
      const error = { message: text(args?.message) ?? 'Error sin mensaje', stack: text(args?.stack) };
      logError({ source: 'renderer', screen: text(args?.screen), error });
      return null;
    },
  };
  return {
    call(name, args, { screen = null } = {}) {
      return toResponse(
        () => {
          if (!Object.hasOwn(handlers, name)) throw new TypeError(`Función desconocida: ${String(name)}`);
          return handlers[name](args);
        },
        { logError, screen },
      );
    },
  };
}
