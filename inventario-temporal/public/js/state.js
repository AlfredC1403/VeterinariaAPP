// Estado de la sesión y de las listas. Las listas guardan página, filtros y
// búsqueda en sessionStorage para conservarlos al volver de un detalle (RD-19).
import { can as userCan } from './shared/permissions.js';

// `offline` es true cuando la app abrió sin conexión con el usuario guardado en el navegador.
export const session = {
  me: null,
  branchId: null,
  offline: false,
};

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const meListeners = new Set();

export function onMeChange(listener) {
  meListeners.add(listener);
}

// Conserva la sucursal elegida si sigue activa; si se desactivó, pasa a otra.
export function setMe(me) {
  session.me = me;
  const allowed = me.branches.map((b) => b.id);
  const preferred = [session.branchId, storage()?.getItem('branchId'), me.user.branchId].find((id) => allowed.includes(id));
  session.branchId = preferred ?? allowed[0] ?? null;
  meListeners.forEach((listener) => listener(me));
}

export function setBranch(branchId) {
  session.branchId = branchId;
  try {
    storage()?.setItem('branchId', branchId);
  } catch {
    // Sin almacenamiento la sucursal elegida dura hasta recargar.
  }
}

export function currentBranch() {
  return session.me?.branches.find((b) => b.id === session.branchId) ?? null;
}

export function can(permission) {
  return userCan(session.me?.user, permission);
}

export function loadListState(key, defaults) {
  try {
    const raw = storage()?.getItem(`list:${key}`);
    return raw ? { ...defaults, ...JSON.parse(raw) } : { ...defaults };
  } catch {
    return { ...defaults };
  }
}

export function saveListState(key, state) {
  try {
    storage()?.setItem(`list:${key}`, JSON.stringify(state));
  } catch {
    // Sin almacenamiento la lista vuelve a la primera página.
  }
}
