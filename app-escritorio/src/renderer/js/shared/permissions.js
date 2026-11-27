// Permisos por puesto (propuesta, sección 4, y plan, Fase 2). La capa de datos los aplica en cada función (RD-32);
// la pantalla solo los usa para mostrar u ocultar botones.

export const ROLE_LABELS = { cajero: 'Cajero', administrador: 'Administrador' };

const CASHIER_AND_ADMIN = ['cajero', 'administrador'];
const EVERYONE = ['cajero', 'administrador', 'superadmin'];

// El superadmin ve todo pero no cambia datos del negocio: solo maneja herramientas técnicas y la configuración.
// Las acciones del negocio ya tienen su permiso para que cada fase solo tenga que usarlo.
const RULES = {
  'business.view': EVERYONE,
  'sales.create': CASHIER_AND_ADMIN,
  'sales.void': CASHIER_AND_ADMIN,
  'sales.return': CASHIER_AND_ADMIN,
  'credit.pay': CASHIER_AND_ADMIN,
  'customers.manage': CASHIER_AND_ADMIN,
  'products.manage': CASHIER_AND_ADMIN,
  'inventory.entry': CASHIER_AND_ADMIN,
  'inventory.adjust': CASHIER_AND_ADMIN,
  'inventory.void': CASHIER_AND_ADMIN,
  'cash.open': CASHIER_AND_ADMIN,
  'cash.close': CASHIER_AND_ADMIN,
  'cash.withdraw': CASHIER_AND_ADMIN,
  // Decisión 15 del plan: el cajero también reabre, porque el administrador no está en las tres sucursales.
  'cash.reopen': CASHIER_AND_ADMIN,
  'tickets.print': EVERYONE,
  // El cajero elige la impresora y el ancho del papel: el administrador no está en las tres sucursales.
  'printer.manage': EVERYONE,
  // Decisión 12 del plan: el cajero ve los 11 reportes igual que el administrador. El superadmin consulta todo.
  'reports.view': EVERYONE,
  'users.view': ['administrador', 'superadmin'],
  'users.manage': ['administrador'],
  'audit.view': ['administrador', 'superadmin'],
  'settings.manage': ['administrador', 'superadmin'],
  'tools.technical': ['superadmin'],
};

export const PERMISSIONS = Object.keys(RULES);

export function can(user, permission) {
  if (!user || !user.active) return false;
  return Object.hasOwn(RULES, permission) && RULES[permission].includes(user.role);
}
