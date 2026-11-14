import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { emptyState } from '../ui/states.js';
import { can, loadListState, saveListState, session } from '../state.js';
import { daysLeftText, expiryFilterOptions } from '../shared/expiry.js';
import { expiryChip, money, pageHead, qty, rowLink, today } from './common.js';
import { downloadCsv } from './download.js';
import { openEntryModal } from './forms.js';
import { pagedList } from './paged-list.js';

const FILTERS_KEY = 'expiring-filters';
const DEFAULT_FILTERS = { q: '', categoryId: null, status: 'soon' };

export async function renderExpiring(container) {
  const options = expiryFilterOptions(session.me.settings);
  const filters = loadListState(FILTERS_KEY, { ...DEFAULT_FILTERS, branchId: null });
  if (filters.branchId !== session.branchId) Object.assign(filters, { q: '', categoryId: null, branchId: session.branchId });
  if (!options.some((o) => o.value === filters.status)) filters.status = 'soon';
  saveListState(FILTERS_KEY, filters);
  const query = () => ({ branchId: session.branchId, q: filters.q, categoryId: filters.categoryId, status: filters.status });

  function apply(changes) {
    Object.assign(filters, changes);
    saveListState(FILTERS_KEY, filters);
    list.resetPage();
  }

  function setFilters(changes) {
    clearTimeout(timer);
    search.value = changes.q ?? search.value;
    if ('categoryId' in changes) category.setValue(changes.categoryId);
    if ('status' in changes) status.setValue(changes.status);
    apply(changes);
  }

  // Con filtros ofrece quitarlos; sin ellos distingue 'nada por revisar' de 'ningún lote con fecha'.
  function emptyView() {
    const button = (label, onclick) => h('button', { type: 'button', class: 'btn', onclick }, label);
    const { expiryYellowDays } = session.me.settings;
    if (filters.q || filters.categoryId || !['soon', 'all'].includes(filters.status)) {
      return emptyState(
        'Ningún lote con existencia coincide con la búsqueda o los filtros.',
        button('Quitar filtros', () => setFilters(DEFAULT_FILTERS)),
      );
    }
    if (filters.status === 'soon') {
      return emptyState(
        `No hay lotes vencidos ni que venzan en ${expiryYellowDays} días o menos.`,
        button('Ver todos los lotes con fecha', () => setFilters({ status: 'all' })),
      );
    }
    return emptyState(
      'Todavía no hay lotes con existencia y fecha de vencimiento en esta sucursal. Aparecen al registrar una entrada con fecha de vencimiento.',
      can('inventory.entry') ? button('Registrar entrada', () => openEntryModal({ onDone: () => list.load() })) : null,
    );
  }

  const search = textInput({ value: filters.q, maxlength: 100, placeholder: 'Producto, código o lote' });
  search.setAttribute('type', 'search');
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => apply({ q: search.value }), 300);
  });
  const category = createSelect({
    options: [
      { value: null, label: 'Todas' },
      ...session.me.categories.map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (desactivada)` })),
    ],
    value: filters.categoryId,
    onChange: (value) => apply({ categoryId: value }),
  });
  const status = createSelect({ options, value: filters.status, onChange: (value) => apply({ status: value }) });

  const list = pagedList({
    key: 'expiring',
    path: '/api/batches/expiring',
    query,
    caption: 'Lotes por vencer',
    empty: emptyView,
    columns: [
      {
        label: 'Producto',
        className: 'cell-wrap',
        render: (b) =>
          h(
            'div',
            {},
            rowLink(`#/producto/${b.productId}?desde=vencimientos`, b.productName),
            b.code ? h('div', { class: 'muted small' }, b.code) : null,
            b.active ? null : [' ', h('span', { class: 'chip chip-neutral' }, 'Desactivado')],
          ),
      },
      { label: 'Categoría', render: (b) => b.categoryName },
      { label: 'Lote', className: 'cell-wrap', render: (b) => b.lotCode ?? 'Sin lote' },
      {
        label: 'Vencimiento',
        render: (b) => h('div', {}, expiryChip(b.expiryStatus, b.expiresOn), h('div', { class: 'muted small' }, daysLeftText(b.daysLeft))),
      },
      { label: 'Existencia', num: true, render: (b) => qty(b.stock, b.unit) },
      { label: 'Valor al costo', num: true, render: (b) => money(b.valueCents) },
    ],
  });

  container.replaceChildren(
    pageHead(
      'Vencimientos',
      'Cada lote con existencia y fecha de vencimiento de esta sucursal, del que vence antes al que vence después.',
      can('export.csv')
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn',
              onclick: () => downloadCsv('/api/export/expiring.csv', `lotes-por-vencer-${today()}.csv`, query()),
            },
            'Descargar lista (CSV)',
          )
        : null,
    ),
    h(
      'div',
      { class: 'toolbar' },
      field({ label: 'Buscar', control: search, className: 'field-search' }).el,
      field({ label: 'Categoría', control: category }).el,
      field({ label: 'Estado', control: status, className: 'field-wide' }).el,
    ),
    list.el,
  );
  await list.load();
}
