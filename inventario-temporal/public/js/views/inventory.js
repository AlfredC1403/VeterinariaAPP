import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createCheckbox } from '../ui/checkbox.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { can, loadListState, saveListState, session } from '../state.js';
import { DEFAULT_PAGE_SIZE } from '../shared/constants.js';
import { filterCatalog, pageOf } from '../shared/offline-catalog.js';
import { cachedCatalog } from '../offline/sync.js';
import { openEntryModal, openOutputModal, openProductModal } from './forms.js';
import { dataTable, dateTime, expiryChip, money, pageHead, qty, rowLink } from './common.js';

const STATUS_OPTIONS = [
  { value: 'all', label: 'Todos' },
  { value: 'red', label: 'Vence pronto' },
  { value: 'yellow', label: 'Por vencer' },
  { value: 'expired', label: 'Con lotes vencidos' },
  { value: 'low', label: 'Existencia baja' },
  { value: 'out', label: 'Agotados' },
];
const LIST_KEY = 'inventory';

export async function renderInventory(container, { query }) {
  const state = loadListState(LIST_KEY, {
    q: '',
    categoryId: null,
    status: 'all',
    includeInactive: false,
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    branchId: null,
  });
  if (state.branchId !== session.branchId) Object.assign(state, { page: 1, branchId: session.branchId });
  if (query.get('estado')) {
    // Sin los desactivados, para que la lista muestre los mismos productos que el número tocado en Reportes.
    Object.assign(state, { status: query.get('estado'), page: 1, q: '', categoryId: null, includeInactive: false });
    history.replaceState(null, '', '#/inventario');
  }
  // Después de leer la dirección, que puede traer un estado escrito a mano que no existe.
  if (!STATUS_OPTIONS.some((o) => o.value === state.status)) state.status = 'all';
  saveListState(LIST_KEY, state);

  const search = textInput({ value: state.q, maxlength: 100, placeholder: 'Nombre o código' });
  search.setAttribute('type', 'search');
  search.dataset.shortcut = 'search';
  const category = createSelect({
    options: [
      { value: null, label: 'Todas' },
      ...session.me.categories.map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (desactivada)` })),
    ],
    value: state.categoryId,
    onChange: (value) => update({ categoryId: value, page: 1 }),
  });
  const status = createSelect({ options: STATUS_OPTIONS, value: state.status, onChange: (value) => update({ status: value, page: 1 }) });
  // Solo quien edita productos puede ver los desactivados para volver a activarlos.
  const inactive = can('products.edit')
    ? createCheckbox({
        label: 'Incluir productos desactivados',
        checked: state.includeInactive,
        onChange: (checked) => update({ includeInactive: checked, page: 1 }),
      })
    : null;
  const results = h('div', {});
  const canEntry = can('inventory.entry');
  const canOutput = can('inventory.output');

  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => update({ q: search.value, page: 1 }), 300);
  });

  function update(changes) {
    Object.assign(state, changes);
    saveListState(LIST_KEY, state);
    load();
  }

  // Solo se dibuja la respuesta de la última carga: una más lenta de un filtro anterior se descarta.
  let loadToken = 0;
  async function load() {
    results.replaceChildren(loadingState());
    const token = ++loadToken;
    let data;
    try {
      data = await api('/api/inventory', {
        query: {
          branchId: session.branchId,
          q: state.q,
          categoryId: state.categoryId,
          status: state.status,
          includeInactive: inactive && state.includeInactive ? 'true' : null,
          page: state.page,
          pageSize: state.pageSize,
        },
      });
    } catch (error) {
      if (token !== loadToken) return;
      if (error.offline) return renderSaved(token);
      results.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    if (data.total === 0) {
      const filtered = state.q || state.categoryId || state.status !== 'all';
      results.replaceChildren(
        emptyState(
          filtered ? 'Ningún producto coincide con la búsqueda o los filtros.' : 'Todavía no hay productos.',
          filtered
            ? h('button', { type: 'button', class: 'btn', onclick: () => resetFilters() }, 'Quitar filtros')
            : newProductButton('Crear el primer producto'),
        ),
      );
      return;
    }
    if (state.page > data.pages) return update({ page: data.pages });
    results.replaceChildren(
      dataTable({
        caption: 'Inventario',
        rows: data.items,
        onRowClick: (p) => (location.hash = `#/producto/${p.id}`),
        columns: [
          {
            label: 'Producto',
            className: 'cell-wrap',
            render: (p) =>
              h(
                'div',
                {},
                rowLink(`#/producto/${p.id}`, p.name),
                p.code ? h('div', { class: 'muted small' }, p.code) : null,
                p.active ? null : [' ', h('span', { class: 'chip chip-neutral' }, 'Desactivado')],
              ),
          },
          { label: 'Categoría', render: (p) => p.categoryName },
          {
            label: 'Existencia',
            num: true,
            render: (p) =>
              h(
                'span',
                {},
                qty(p.stock, p.unit),
                ' ',
                p.lowStock ? h('span', { class: 'chip chip-low' }, p.stock <= 0 ? 'Agotado' : 'Baja') : null,
              ),
          },
          { label: 'Vencimiento', render: (p) => expiryChip(p.expiryStatus, p.nextExpiry) },
          { label: 'Precio', num: true, render: (p) => money(p.salePriceCents) },
          { label: 'Costo', num: true, render: (p) => money(p.costCents) },
          canEntry || canOutput
            ? {
                label: 'Acciones',
                render: (p) =>
                  h(
                    'div',
                    { class: 'cell-actions' },
                    canEntry
                      ? h(
                          'button',
                          { type: 'button', class: 'btn btn-small', onclick: () => openEntryModal({ product: p, onDone: load }) },
                          'Entrada',
                        )
                      : null,
                    canOutput
                      ? h(
                          'button',
                          {
                            type: 'button',
                            class: 'btn btn-small',
                            disabled: p.stock <= 0,
                            onclick: () => openOutputModal({ product: p, onDone: load }),
                          },
                          'Salida',
                        )
                      : null,
                  ),
              }
            : null,
        ].filter(Boolean),
      }),
      pagination({ ...data, onChange: (changes) => update(changes) }),
    );
  }

  // Sin conexión muestra la existencia que el navegador guardó la última vez que hubo internet.
  async function renderSaved(token) {
    const catalog = await cachedCatalog(session.branchId);
    if (token !== loadToken) return;
    if (!catalog) {
      results.replaceChildren(
        errorState(
          { message: 'Sin conexión, y este equipo no tiene el inventario guardado. Volver a intentar cuando regrese el internet.' },
          load,
        ),
      );
      return;
    }
    const categories = new Map(session.me.categories.map((c) => [c.id, c.name]));
    const data = pageOf(filterCatalog(catalog.items, state), state);
    const notice = h(
      'p',
      { class: 'form-notice', role: 'status' },
      `Sin conexión. Existencia guardada en este equipo el ${dateTime(catalog.savedAt)}; no incluye lo que falta subir. Los productos y su detalle necesitan conexión.${inactive ? ' Los productos desactivados no se guardan en el equipo, así que no aparecen.' : ''}`,
    );
    if (data.total === 0) {
      results.replaceChildren(
        notice,
        emptyState(
          'Ningún producto guardado coincide con la búsqueda o los filtros.',
          h('button', { type: 'button', class: 'btn', onclick: () => resetFilters() }, 'Quitar filtros'),
        ),
      );
      return;
    }
    const saved = (p) => ({ ...p, fromCache: true });
    results.replaceChildren(
      notice,
      dataTable({
        caption: 'Inventario guardado en este equipo',
        rows: data.items,
        columns: [
          {
            label: 'Producto',
            className: 'cell-wrap',
            render: (p) =>
              h('div', {}, h('span', { class: 'cell-title' }, p.name), p.code ? h('div', { class: 'muted small' }, p.code) : null),
          },
          { label: 'Categoría', render: (p) => categories.get(p.categoryId) ?? '' },
          {
            label: 'Existencia guardada',
            num: true,
            render: (p) =>
              h(
                'span',
                {},
                qty(p.stock, p.unit),
                ' ',
                p.lowStock ? h('span', { class: 'chip chip-low' }, p.stock <= 0 ? 'Agotado' : 'Baja') : null,
              ),
          },
          { label: 'Vencimiento', render: (p) => expiryChip(p.expiryStatus, p.nextExpiry) },
          canEntry || canOutput
            ? {
                label: 'Acciones',
                render: (p) =>
                  h(
                    'div',
                    { class: 'cell-actions' },
                    canEntry
                      ? h(
                          'button',
                          { type: 'button', class: 'btn btn-small', onclick: () => openEntryModal({ product: saved(p), onDone: load }) },
                          'Entrada',
                        )
                      : null,
                    canOutput
                      ? h(
                          'button',
                          { type: 'button', class: 'btn btn-small', onclick: () => openOutputModal({ product: saved(p), onDone: load }) },
                          'Salida',
                        )
                      : null,
                  ),
              }
            : null,
        ].filter(Boolean),
      }),
      pagination({ ...data, onChange: (changes) => update(changes) }),
    );
  }

  function resetFilters() {
    search.value = '';
    category.setValue(null);
    status.setValue('all');
    update({ q: '', categoryId: null, status: 'all', page: 1 });
  }

  function newProductButton(label) {
    if (!can('products.create')) return null;
    const open = () => openProductModal({ onDone: (id) => (location.hash = `#/producto/${id}`) });
    return h('button', { type: 'button', class: 'btn btn-primary', onclick: open }, label);
  }

  container.replaceChildren(
    pageHead('Inventario', 'Existencia de cada producto en esta sucursal.', newProductButton('Nuevo producto')),
    h(
      'div',
      { class: 'toolbar' },
      field({ label: 'Buscar', control: search, className: 'field-search' }).el,
      field({ label: 'Categoría', control: category }).el,
      field({ label: 'Estado', control: status }).el,
      inactive?.el,
    ),
    results,
  );
  await load();
}
