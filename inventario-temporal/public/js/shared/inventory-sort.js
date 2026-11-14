// Orden de la lista de inventario, compartido por el servidor, la pantalla y el catálogo sin conexión.
// `nullsLast`: lo que no tiene dato (sin vencimiento, sin precio) va al final en los dos sentidos.
export const INVENTORY_SORTS = {
  name: { label: 'Nombre', asc: 'Nombre (A a Z)', desc: 'Nombre (Z a A)' },
  category: { label: 'Categoría', asc: 'Categoría (A a Z)', desc: 'Categoría (Z a A)' },
  stock: { label: 'Existencia', asc: 'Existencia (menor primero)', desc: 'Existencia (mayor primero)' },
  expiry: { label: 'Vencimiento', asc: 'Vencimiento (más próximo primero)', desc: 'Vencimiento (más lejano primero)', nullsLast: true },
  price: { label: 'Precio', asc: 'Precio (menor primero)', desc: 'Precio (mayor primero)', nullsLast: true },
  cost: { label: 'Costo', asc: 'Costo (menor primero)', desc: 'Costo (mayor primero)', nullsLast: true },
};

export const DEFAULT_SORT = { sort: 'name', dir: 'asc' };

export function normalizeSort(sort, dir) {
  if (!INVENTORY_SORTS[sort]) return { ...DEFAULT_SORT };
  return { sort, dir: dir === 'desc' ? 'desc' : 'asc' };
}

// Opciones del selector "Ordenar por": valor "clave:sentido".
export const SORT_OPTIONS = Object.entries(INVENTORY_SORTS).flatMap(([key, s]) => [
  { value: `${key}:asc`, label: s.asc },
  { value: `${key}:desc`, label: s.desc },
]);

// Clic en un encabezado: la misma columna invierte el sentido; otra columna empieza ascendente.
export function nextSort(current, key) {
  if (current.sort === key) return { sort: key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { sort: key, dir: 'asc' };
}
