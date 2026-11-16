import { h } from './dom.js';
import { STATUS_OPTIONS, textInput } from './list-filters.js';
import { createSelect } from './select.js';
import { pagination } from './pagination.js';
import { emptyState, errorState, loadingState } from './states.js';
import { restoreRowFocus } from './row-actions.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { listMemory } from '../shared/pagination.js';

const SEARCH_DELAY_MS = 250;

// Lista con búsqueda, Mostrar, filtros y paginación que recuerda página, búsqueda y filtros (RD-18, RD-19).
// filters: [{ key, select, initial }]; el select ya tiene que mostrar el valor guardado. empty(ctx) da { message, action }.
// focusFallback recibe el foco cuando el botón usado desaparece al redibujar.
export function createListScreen({
  listKey,
  api,
  loadingText,
  search: searchOptions,
  filters = [],
  extraArgs = () => ({}),
  table,
  empty,
  focusFallback,
}) {
  let state = listMemory.restore(listKey);
  let token = 0;
  let timer = null;
  const search = textInput({ ...searchOptions, value: state.search });
  const status = createSelect({
    ariaLabel: 'Mostrar',
    options: STATUS_OPTIONS,
    value: state.filters.status ?? 'active',
    onChange: () => reload({ page: 1 }),
  });
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });
  for (const filter of filters) state.filters[filter.key] ??= filter.initial;

  function save(patch = {}) {
    const values = { status: status.value };
    for (const f of filters) values[f.key] = f.select.value;
    state = { ...state, ...patch, search: search.value, filters: values };
    listMemory.save(listKey, state);
  }

  // showId: la lista va a la página donde quedó ese registro, si los filtros lo dejan ver.
  async function reload(patch = {}, { showId = null } = {}) {
    // Esta carga ya lleva lo escrito en la búsqueda; la pendiente volvería a la página 1.
    clearTimeout(timer);
    save(patch);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState(loadingText));
    try {
      const data = await call(api, {
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        status: state.filters.status,
        ...extraArgs(state),
        ...(showId === null ? {} : { showId }),
      });
      if (mine !== token) return;
      if (data.page !== state.page) {
        state = { ...state, page: data.page };
        listMemory.save(listKey, state);
      }
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry }));
    }
    restoreRowFocus(results, focusFallback);
  }

  // El botón Intentar de nuevo desaparece al redibujar: el foco va a focusFallback y no se pierde en la página.
  async function retry() {
    await reload();
    if (document.activeElement === document.body) focusFallback?.focus();
  }

  function resetFilters() {
    search.value = '';
    status.setValue('active');
    for (const f of filters) f.select.setValue(f.initial);
  }

  // El botón Quitar filtros desaparece con la lista nueva: el foco va a la búsqueda y no se pierde en la página.
  function clearFilters() {
    resetFilters();
    search.focus();
    reload({ page: 1 });
  }

  function draw(data) {
    if (data.total === 0) {
      const filtered =
        Boolean(state.search) || state.filters.status !== 'active' || filters.some((f) => state.filters[f.key] !== f.initial);
      results.replaceChildren(
        emptyState(
          empty({
            data,
            filtered,
            search: state.search,
            status: state.filters.status,
            clear: { label: 'Quitar filtros', onClick: clearFilters },
          }),
        ),
      );
      return;
    }
    results.replaceChildren(
      table(data),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => reload({ page: 1 }), SEARCH_DELAY_MS);
  });

  return {
    filtersEl: h('div', { class: 'filters' }, search, ...filters.map((f) => f.select.el), status.el),
    results,
    reload,
    resetFilters,
    showLoading: () => results.replaceChildren(loadingState(loadingText)),
    savedFilter: (key) => state.filters[key],
  };
}
