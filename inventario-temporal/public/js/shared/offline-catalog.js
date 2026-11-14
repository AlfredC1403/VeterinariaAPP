// Búsqueda y filtros sobre el catálogo guardado en el navegador. Como el buscador de las
// listas desplegables, ignora mayúsculas y tildes (el servidor solo ignora mayúsculas).
import { normalizeText } from './text.js';
import { INVENTORY_SORTS, normalizeSort } from './inventory-sort.js';

const STATUS_TESTS = {
  all: () => true,
  low: (p) => p.lowStock,
  out: (p) => p.stock <= 0,
  expired: (p) => p.expiryStatus === 'expired',
  red: (p) => p.expiryStatus === 'red',
  yellow: (p) => p.expiryStatus === 'yellow',
};

export function filterCatalog(items, { q = '', categoryId = null, status = 'all' } = {}) {
  const query = normalizeText(q.trim());
  const matchesStatus = STATUS_TESTS[status] ?? STATUS_TESTS.all;
  return items.filter(
    (p) =>
      (!query || normalizeText(p.name).includes(query) || normalizeText(p.code).includes(query)) &&
      (!categoryId || p.categoryId === categoryId) &&
      matchesStatus(p),
  );
}

export function pageOf(items, { page, pageSize }) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return {
    items: items.slice((current - 1) * pageSize, current * pageSize),
    total: items.length,
    page: current,
    pageSize,
    pages,
  };
}

// El catálogo guardado no trae precios: ordenar por precio o costo sin conexión deja el orden por nombre.
const OFFLINE_VALUES = {
  category: (p, categoryName) => normalizeText(categoryName(p.categoryId)),
  stock: (p) => p.stock,
  expiry: (p) => p.nextExpiry ?? null,
};

export function sortCatalog(items, { sort, dir } = {}, categoryName = () => '') {
  const order = normalizeSort(sort, dir);
  const value = OFFLINE_VALUES[order.sort];
  const byName = (a, b) => normalizeText(a.name).localeCompare(normalizeText(b.name));
  const sign = order.dir === 'desc' ? -1 : 1;
  const nullsLast = INVENTORY_SORTS[order.sort].nullsLast;
  return [...items].sort((a, b) => {
    if (!value) return sign * byName(a, b) || 0;
    const va = value(a, categoryName);
    const vb = value(b, categoryName);
    if (nullsLast && (va === null) !== (vb === null)) return va === null ? 1 : -1;
    if (va !== vb && va !== null) {
      const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      if (cmp) return sign * cmp;
    }
    return byName(a, b);
  });
}
