// Tamaños de página de todas las listas (RD-19).
export const PAGE_SIZES = [10, 25, 50];
export const DEFAULT_PAGE_SIZE = 25;

export function validPageSize(size) {
  return PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE;
}

// Página pedida llevada a una que existe: si se borraron filtros o registros, no queda una página vacía.
export function pageInfo({ total, page = 1, pageSize = DEFAULT_PAGE_SIZE }) {
  const size = validPageSize(pageSize);
  const count = Math.max(0, Math.trunc(Number(total) || 0));
  const pages = Math.max(1, Math.ceil(count / size));
  const requested = Math.trunc(Number(page) || 1);
  const current = Math.min(Math.max(1, requested), pages);
  const offset = (current - 1) * size;
  return {
    page: current,
    pageSize: size,
    pages,
    total: count,
    offset,
    from: count === 0 ? 0 : offset + 1,
    to: Math.min(offset + size, count),
  };
}

// Recuerda página, tamaño, búsqueda y filtros de cada lista, para que al volver del detalle quede igual (RD-19).
// Vive en memoria: al cerrar la app o la sesión las listas vuelven a la primera página.
export function createListMemory() {
  const saved = new Map();
  return {
    save(key, { page = 1, pageSize = DEFAULT_PAGE_SIZE, search = '', filters = {} } = {}) {
      saved.set(key, {
        page: Math.max(1, Math.trunc(Number(page) || 1)),
        pageSize: validPageSize(pageSize),
        search: String(search ?? ''),
        filters: { ...filters },
      });
    },
    restore(key) {
      const state = saved.get(key);
      if (!state) return { page: 1, pageSize: DEFAULT_PAGE_SIZE, search: '', filters: {} };
      return { ...state, filters: { ...state.filters } };
    },
    clear: () => saved.clear(),
  };
}

export const listMemory = createListMemory();
