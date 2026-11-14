import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { can, loadListState, saveListState, session } from '../state.js';
import { daysLeftText } from '../shared/expiry.js';
import { expiryChip, money, pageHead, qty, rowLink, today } from './common.js';
import { downloadCsv } from './download.js';
import { pagedList } from './paged-list.js';

const FILTERS_KEY = 'expiring-filters';

function statusOptions({ expiryRedDays, expiryYellowDays }) {
  return [
    { value: 'soon', label: `Vencidos y que vencen en ${expiryYellowDays} días o menos` },
    { value: 'expired', label: 'Vencidos' },
    { value: 'red', label: `Vencen en ${expiryRedDays} días o menos` },
    { value: 'yellow', label: `Vencen en ${expiryRedDays + 1} a ${expiryYellowDays} días` },
    { value: 'all', label: 'Todos los lotes con fecha' },
  ];
}

export async function renderExpiring(container) {
  const options = statusOptions(session.me.settings);
  const filters = loadListState(FILTERS_KEY, { q: '', categoryId: null, status: 'soon', branchId: null });
  if (filters.branchId !== session.branchId) Object.assign(filters, { q: '', categoryId: null, branchId: session.branchId });
  if (!options.some((o) => o.value === filters.status)) filters.status = 'soon';
  saveListState(FILTERS_KEY, filters);
  const query = () => ({ branchId: session.branchId, q: filters.q, categoryId: filters.categoryId, status: filters.status });

  function apply(changes) {
    Object.assign(filters, changes);
    saveListState(FILTERS_KEY, filters);
    list.resetPage();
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
    emptyText: 'Ningún lote con existencia coincide con la búsqueda o los filtros.',
    columns: [
      {
        label: 'Producto',
        className: 'cell-wrap',
        render: (b) =>
          h(
            'div',
            {},
            rowLink(`#/producto/${b.productId}`, b.productName),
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
      field({ label: 'Estado', control: status }).el,
    ),
    list.el,
  );
  await list.load();
}
