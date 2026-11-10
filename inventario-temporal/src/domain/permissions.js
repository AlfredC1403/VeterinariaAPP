// Permisos por rol. El servidor los aplica en cada ruta; la interfaz solo los usa
// para mostrar u ocultar botones.

const RULES = {
  'inventory.view': ['cashier', 'admin'],
  'inventory.entry': ['cashier', 'admin'],
  'inventory.output': ['cashier', 'admin'],
  'inventory.void': ['admin'],
  'products.create': ['cashier', 'admin'],
  'products.edit': ['admin'],
  'prices.edit': ['cashier', 'admin'],
  'export.csv': ['cashier', 'admin'],
  'users.manage': ['admin'],
  'settings.manage': ['admin'],
  'audit.view': ['admin'],
  'branches.all': ['admin'],
};

export function can(user, permission) {
  if (!user || !user.active) return false;
  return (RULES[permission] ?? []).includes(user.role);
}

// Sucursal sobre la que actúa la petición: el cajero siempre la suya; el
// administrador la que pida.
export function resolveBranch(user, requestedBranchId) {
  if (can(user, 'branches.all')) return requestedBranchId || null;
  return user.branchId;
}

export const PERMISSIONS = Object.keys(RULES);
