// Orden de la lista de inventario, compartido por el servidor, la pantalla y el catálogo sin conexión.
// `offline`: se puede ordenar con el catálogo guardado, que no trae precios. `nullsLast`: lo que no tiene dato (sin vencimiento, sin precio) va al final en los dos sentidos.
export const INVENTORY_SORTS = {
  name: { offline: true, asc: 'Nombre (A a Z)', desc: 'Nombre (Z a A)' },
  category: { offline: true, asc: 'Categoría (A a Z)', desc: 'Categoría (Z a A)' },
  stock: { offline: true, asc: 'Existencia (menor primero)', desc: 'Existencia (mayor primero)' },
  expiry: { offline: true, asc: 'Vence antes primero', desc: 'Vence después primero', nullsLast: true },
  price: { asc: 'Precio (menor primero)', desc: 'Precio (mayor primero)', nullsLast: true },
  cost: { asc: 'Costo (menor primero)', desc: 'Costo (mayor primero)', nullsLast: true },
};

export const DEFAULT_SORT = { sort: 'name', dir: 'asc' };

export function normalizeSort(sort, dir) {
  if (typeof sort !== 'string' || !Object.hasOwn(INVENTORY_SORTS, sort)) return { ...DEFAULT_SORT };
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

// Comparación de nombres como la del servidor (collation es, sin mayúsculas): la tilde no cambia la letra, ñ va después de n,
// y entre dos nombres que solo se diferencian en una tilde va primero el que no la lleva.
export function compareNames(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  return x.localeCompare(y, 'es', { sensitivity: 'base' }) || x.localeCompare(y, 'es', { sensitivity: 'accent' });
}
