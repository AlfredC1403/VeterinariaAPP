// Estado de la sesión y de las listas. Las listas guardan página, filtros y
// búsqueda en sessionStorage para conservarlos al volver de un detalle (RD-19).

export const session = {
  me: null,
  branchId: null,
};

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function setMe(me) {
  session.me = me;
  const saved = storage()?.getItem('branchId');
  const allowed = me.branches.map((b) => b.id);
  session.branchId = allowed.includes(saved) ? saved : (me.user.branchId ?? allowed[0] ?? null);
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
  return Boolean(session.me?.permissions[permission]);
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
