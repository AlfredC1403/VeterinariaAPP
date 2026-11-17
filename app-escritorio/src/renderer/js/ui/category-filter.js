import { createSelect } from './select.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';

const ALL_CATEGORIES = 'all';
const ALL_OPTION = { value: ALL_CATEGORIES, label: 'Todas las categorías' };

export const catalogLabel = (name, active) => (active ? name : `${name} (desactivada)`);

// Filtro por categoría de las listas de productos (Productos e Inventario), con su lugar en createListScreen.
export function createCategoryFilter({ onChange }) {
  const select = createSelect({ ariaLabel: 'Categoría', options: [ALL_OPTION], value: ALL_CATEGORIES, onChange });
  select.el.classList.add('select-wide');
  return {
    select,
    filter: { key: 'categoryId', select, initial: ALL_CATEGORIES },
    categoryId: (state) => (state.filters.categoryId === ALL_CATEGORIES ? null : state.filters.categoryId),
    // Hasta que lleguen las categorías, la guardada queda elegida con un nombre provisional (RD-19).
    restore(saved) {
      if (saved === ALL_CATEGORIES) return;
      select.setOptions([ALL_OPTION, { value: saved, label: 'Cargando categoría...' }]);
      select.setValue(saved);
    },
    async load() {
      try {
        const { categories } = await call('products.options', { allCategories: true });
        select.setOptions([ALL_OPTION, ...categories.map((c) => ({ value: c.id, label: catalogLabel(c.name, c.active) }))]);
      } catch (error) {
        // Sin la lista, el filtro queda en Todas las categorías y la lista se ve igual.
        if (!(error instanceof ApiError)) reportError(error);
        select.setOptions([ALL_OPTION]);
      }
      // Una categoría guardada que ya no está en la lista vuelve a Todas.
      if (select.value === null) select.setValue(ALL_CATEGORIES);
    },
  };
}
