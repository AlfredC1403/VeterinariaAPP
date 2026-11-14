import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { loadListState, saveListState } from '../state.js';
import { DEFAULT_PAGE_SIZE } from '../shared/constants.js';
import { dataTable } from './common.js';

// Lista paginada en el servidor que recuerda su página (RD-19). `query` agrega los filtros de cada pantalla.
export function pagedList({ key, path, columns, emptyText, caption, query = () => ({}) }) {
  const state = loadListState(key, { page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const el = h('div', {});
  // Solo se dibuja la respuesta de la última carga: una más lenta de un filtro anterior se descarta.
  let loadToken = 0;
  async function load() {
    el.replaceChildren(loadingState());
    const token = ++loadToken;
    let data;
    try {
      data = await api(path, { query: { ...query(), page: state.page, pageSize: state.pageSize } });
    } catch (error) {
      if (token !== loadToken) return;
      el.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    if (data.total === 0) return el.replaceChildren(emptyState(emptyText));
    if (state.page > data.pages) {
      state.page = data.pages;
      saveListState(key, state);
      return load();
    }
    el.replaceChildren(
      dataTable({ caption, rows: data.items, columns }),
      pagination({
        ...data,
        onChange: (changes) => {
          Object.assign(state, changes);
          saveListState(key, state);
          load();
        },
      }),
    );
  }
  function resetPage() {
    state.page = 1;
    saveListState(key, state);
    return load();
  }
  return { el, load, resetPage };
}
