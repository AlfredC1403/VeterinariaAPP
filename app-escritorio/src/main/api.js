import { getSettings, setTheme } from './settings.js';

// Funciones que la pantalla puede pedir al proceso principal. Cada una valida sus datos (RD-32).
export function createApi({ db, version }) {
  const handlers = {
    'app.info': () => ({ version }),
    'settings.get': () => getSettings(db),
    'settings.setTheme': (args) => setTheme(db, args?.theme),
  };
  return {
    names: Object.keys(handlers),
    call(name, args) {
      if (!Object.hasOwn(handlers, name)) throw new TypeError(`Función desconocida: ${String(name)}`);
      return handlers[name](args);
    },
  };
}
