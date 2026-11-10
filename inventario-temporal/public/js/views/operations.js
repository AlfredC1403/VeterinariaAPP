import { api, notifySessionExpired } from '../api.js';
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { can, loadListState, saveListState, session } from '../state.js';
import { openVoidModal } from './forms.js';
import { DEFAULT_PAGE_SIZE, KIND_LABELS } from '../shared/constants.js';
import { dataTable, date, dateTime, money, pageHead, qty, rowLink, today } from './common.js';

const KIND_OPTIONS = [
  { value: null, label: 'Todos' },
  { value: 'entry', label: 'Entradas' },
  { value: 'output', label: 'Salidas' },
  { value: 'void', label: 'Anulaciones' },
];

function statusText(op) {
  if (op.voided) return h('span', { class: 'chip chip-neutral' }, `Anulada ${date(op.voided.at)}`);
  if (op.kind === 'void') return h('span', { class: 'small' }, 'Anula una operación anterior');
  return null;
}

// Lista paginada de operaciones. Con `productId` se usa dentro del detalle del producto.
export function operationsList({ listKey, productId = null, filtersEl = null, getFilters = () => ({}), onChanged }) {
  const state = loadListState(listKey, { page: 1, pageSize: DEFAULT_PAGE_SIZE, branchId: null, productId: null });
  if (state.branchId !== session.branchId || state.productId !== productId)
    Object.assign(state, { page: 1, branchId: session.branchId, productId });
  const results = h('div', {});

  function update(changes) {
    Object.assign(state, changes);
    saveListState(listKey, state);
    load();
  }

  // Solo se dibuja la respuesta de la última carga: una más lenta de un filtro anterior se descarta.
  let loadToken = 0;
  async function load() {
    results.replaceChildren(loadingState());
    const token = ++loadToken;
    let data;
    try {
      data = await api('/api/operations', {
        query: { branchId: session.branchId, productId, page: state.page, pageSize: state.pageSize, ...getFilters() },
      });
    } catch (error) {
      if (token !== loadToken) return;
      results.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    if (data.total === 0) {
      results.replaceChildren(
        emptyState(productId ? 'Este producto todavía no tiene movimientos en esta sucursal.' : 'No hay movimientos con estos filtros.'),
      );
      return;
    }
    if (state.page > data.pages) return update({ page: data.pages });
    const columns = [
      {
        label: 'Fecha',
        render: (op) =>
          h(
            'div',
            {},
            h('span', { class: 'nowrap' }, dateTime(op.occurredAt)),
            dateTime(op.occurredAt) !== dateTime(op.createdAt)
              ? h('div', { class: 'muted small nowrap' }, `Subida ${dateTime(op.createdAt)}`)
              : null,
          ),
      },
      { label: 'Tipo', render: (op) => h('span', { class: 'cell-title' }, KIND_LABELS[op.kind]) },
      productId
        ? null
        : { label: 'Producto', className: 'cell-wrap', render: (op) => rowLink(`#/producto/${op.productId}`, op.productName) },
      { label: 'Cantidad', num: true, render: (op) => qty(op.quantity, op.unit) },
      { label: 'Lote', render: (op) => op.lots ?? '' },
      { label: 'Costo', num: true, render: (op) => (op.kind === 'entry' ? money(op.unitCostCents) : '') },
      {
        label: 'Motivo',
        className: 'cell-wrap',
        render: (op) => h('div', {}, op.reason, op.note ? h('div', { class: 'muted small' }, op.note) : null),
      },
      { label: 'Usuario', render: (op) => op.userName },
      {
        label: 'Estado',
        render: (op) =>
          h(
            'div',
            { class: 'cell-actions' },
            statusText(op),
            can('inventory.void') && op.kind !== 'void' && !op.voided
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-small',
                    onclick: () =>
                      openVoidModal({
                        operation: op,
                        onDone: () => {
                          load();
                          onChanged?.();
                        },
                      }),
                  },
                  'Anular',
                )
              : null,
          ),
      },
    ].filter(Boolean);
    results.replaceChildren(
      dataTable({ caption: 'Movimientos', rows: data.items, columns, rowClass: (op) => (op.voided ? 'row-voided' : '') }),
      pagination({ ...data, onChange: (changes) => update(changes) }),
    );
  }

  return { el: h('div', {}, filtersEl, results), load, resetPage: () => update({ page: 1 }) };
}

async function download(path, filename) {
  try {
    const response = await fetch(`${path}?branchId=${encodeURIComponent(session.branchId)}`, { credentials: 'same-origin' });
    if (response.status === 401) return notifySessionExpired();
    if (!response.ok) {
      toast('El servidor no pudo preparar el archivo. Volver a intentar en unos minutos.', { type: 'error' });
      return;
    }
    const blob = await response.blob();
    const link = h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    toast('Archivo descargado.');
  } catch {
    toast('No se pudo descargar el archivo. Revisar la conexión y volver a intentar.', { type: 'error' });
  }
}

export async function renderOperations(container) {
  const filters = loadListState('operations-filters', { kind: null, from: '', to: '' });
  const save = () => saveListState('operations-filters', filters);
  const kind = createSelect({ options: KIND_OPTIONS, value: filters.kind, onChange: (v) => apply({ kind: v }) });
  const from = createDatePicker({ label: 'Desde', value: filters.from, today, onChange: applyDates });
  const to = createDatePicker({ label: 'Hasta', value: filters.to, today, onChange: applyDates });
  const fromField = field({ label: 'Desde', control: from });
  const toField = field({ label: 'Hasta', control: to });

  function apply(changes) {
    Object.assign(filters, changes);
    save();
    list.resetPage();
  }

  // Se aplican los dos valores visibles juntos: un Hasta rechazado antes queda aplicado al corregir Desde.
  function applyDates() {
    fromField.setError(from.error());
    toField.setError(to.error());
    if (from.error() || to.error()) return;
    if (from.value && to.value && from.value > to.value) {
      toField.setError('La fecha Hasta tiene que ser igual o posterior a Desde.');
      return;
    }
    apply({ from: from.value, to: to.value });
  }

  const list = operationsList({
    listKey: 'operations',
    getFilters: () => ({ kind: filters.kind, from: filters.from, to: filters.to }),
    filtersEl: h('div', { class: 'toolbar' }, field({ label: 'Tipo', control: kind }).el, fromField.el, toField.el),
  });

  container.replaceChildren(
    pageHead(
      'Movimientos',
      'Entradas, salidas y anulaciones de esta sucursal.',
      h(
        'button',
        { type: 'button', class: 'btn', onclick: () => download('/api/export/operations.csv', `movimientos-${today()}.csv`) },
        'Descargar movimientos (CSV)',
      ),
      h(
        'button',
        { type: 'button', class: 'btn', onclick: () => download('/api/export/inventory.csv', `inventario-${today()}.csv`) },
        'Descargar inventario (CSV)',
      ),
    ),
    list.el,
  );
  await list.load();
}
