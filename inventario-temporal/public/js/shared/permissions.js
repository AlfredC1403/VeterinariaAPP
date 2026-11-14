// Permisos por rol, compartidos con la interfaz. El servidor los aplica en cada ruta;
// la interfaz solo los usa para mostrar u ocultar botones, también sin conexión.

export const ROLES = ['cashier', 'admin', 'superadmin'];

// El administrador registra y ajusta en cualquier sucursal, agrega categorías y unidades, ve los reportes y los diseños
// propuestos para la app final; el superadmin además administra usuarios y ajustes, y es el único que ve la auditoría.
const RULES = {
  'inventory.view': ['cashier', 'admin', 'superadmin'],
  'inventory.entry': ['cashier', 'admin', 'superadmin'],
  'inventory.output': ['cashier', 'admin', 'superadmin'],
  'inventory.void': ['cashier', 'admin', 'superadmin'],
  'products.create': ['cashier', 'admin', 'superadmin'],
  'products.edit': ['cashier', 'admin', 'superadmin'],
  'export.csv': ['cashier', 'admin', 'superadmin'],
  'catalog.manage': ['admin', 'superadmin'],
  'reports.view': ['admin', 'superadmin'],
  'users.manage': ['superadmin'],
  'settings.manage': ['superadmin'],
  'audit.view': ['superadmin'],
  'branches.all': ['admin', 'superadmin'],
  'designs.view': ['admin', 'superadmin'],
};

export function can(user, permission) {
  if (!user || !user.active) return false;
  return (RULES[permission] ?? []).includes(user.role);
}

export const PERMISSIONS = Object.keys(RULES);
