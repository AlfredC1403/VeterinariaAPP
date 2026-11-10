// Textos y valores que comparten el servidor y la interfaz.

export const PAGE_SIZES = [10, 25, 50];
export const DEFAULT_PAGE_SIZE = 25;

export const KIND_LABELS = { entry: 'Entrada', output: 'Salida', void: 'Anulación' };
export const ROLE_LABELS = { cashier: 'Cajero', admin: 'Administrador', superadmin: 'Superadmin' };

// Límites de la hora real de una operación registrada sin conexión.
export const OCCURRED_AT_MAX_FUTURE_MINUTES = 5;
export const OCCURRED_AT_MAX_AGE_DAYS = 7;
