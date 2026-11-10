// Permisos por rol, compartidos con la interfaz. El servidor los aplica en cada ruta;
// la interfaz solo los usa para mostrar u ocultar botones, también sin conexión.

export const ROLES = ['cashier', 'admin', 'superadmin'];

// El administrador es de solo consulta; el superadmin es el único que administra usuarios.
const RULES = {
  'inventory.view': ['cashier', 'admin', 'superadmin'],
  'inventory.entry': ['cashier', 'superadmin'],
  'inventory.output': ['cashier', 'superadmin'],
  'inventory.void': ['cashier', 'superadmin'],
  'products.create': ['cashier', 'superadmin'],
  'products.edit': ['cashier', 'superadmin'],
  'prices.edit': ['cashier', 'superadmin'],
  'export.csv': ['cashier', 'admin', 'superadmin'],
  'users.manage': ['superadmin'],
  'settings.manage': ['superadmin'],
  'audit.view': ['admin', 'superadmin'],
  'branches.all': ['admin', 'superadmin'],
};

export function can(user, permission) {
  if (!user || !user.active) return false;
  return (RULES[permission] ?? []).includes(user.role);
}

export const PERMISSIONS = Object.keys(RULES);
