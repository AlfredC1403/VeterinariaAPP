// Búsqueda y filtros sobre el catálogo guardado en el navegador. Como el buscador de las
// listas desplegables, ignora mayúsculas y tildes (el servidor solo ignora mayúsculas).
import { normalizeText } from './text.js';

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
