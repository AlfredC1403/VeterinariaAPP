// Búsqueda y filtros sobre el catálogo guardado en el navegador, con las mismas reglas
// que la lista de inventario del servidor.

function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

const STATUS_TESTS = {
  all: () => true,
  low: (p) => p.lowStock,
  out: (p) => p.stock <= 0,
  expired: (p) => p.expiryStatus === 'expired',
  red: (p) => p.expiryStatus === 'red',
  yellow: (p) => p.expiryStatus === 'yellow',
};

export function filterCatalog(items, { q = '', categoryId = null, status = 'all' } = {}) {
  const query = normalize(q.trim());
  const matchesStatus = STATUS_TESTS[status] ?? STATUS_TESTS.all;
  return items.filter(
    (p) =>
      (!query || normalize(p.name).includes(query) || normalize(p.code).includes(query)) &&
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
