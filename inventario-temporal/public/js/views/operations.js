import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { can, loadListState, saveListState, session } from '../state.js';
import { openCorrectionModal, openVoidModal } from './forms.js';
import { DEFAULT_PAGE_SIZE, KIND_LABELS } from '../shared/constants.js';
import { dataTable, date, dateTime, money, pageHead, qty, rowLink, today } from './common.js';
import { downloadCsv } from './download.js';

const KIND_OPTIONS = [
  { value: null, label: 'Todos' },
  { value: 'entry', label: 'Entradas' },
  { value: 'output', label: 'Salidas' },
  { value: 'void', label: 'Anulaciones' },
];

function statusText(op) {
  if (op.voided) return h('span', { class: 'chip chip-neutral' }, `${op.correctedById ? 'Corregida' : 'Anulada'} ${date(op.voided.at)}`);
  if (op.kind === 'void')
    return h('span', { class: 'small' }, op.voidsForCorrection ? 'Anulación por corrección' : 'Anula una operación anterior');
  if (op.correctsOperationId) return h('span', { class: 'small' }, 'Corrige un registro anterior');
  return null;
}

// Corregir pide también el permiso de registrar ese tipo de operación.
const canCorrect = (op) => can('inventory.void') && can(op.kind === 'entry' ? 'inventory.entry' : 'inventory.output');

// Lista paginada de operaciones. Con `productId` se usa dentro del detalle del producto.
export function operationsList({
  listKey,
  productId = null,
  filtersEl = null,
  getFilters = () => ({}),
  emptyAction = null,
  onLoaded,
  onChanged,
}) {
  const state = loadListState(listKey, { page: 1, pageSize: DEFAULT_PAGE_SIZE, branchId: null, productId: null });
  if (state.branchId !== session.branchId || state.productId !== productId)
    Object.assign(state, { page: 1, branchId: session.branchId, productId });
  const results = h('div', {});

  function update(changes) {
    Object.assign(state, changes);
    saveListState(listKey, state);
    load();
  }

  function changed() {
    load();
    onChanged?.();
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
    onLoaded?.();
    if (data.total === 0) {
      results.replaceChildren(
        emptyState(
          productId ? 'Este producto todavía no tiene movimientos en esta sucursal.' : 'No hay movimientos con estos filtros.',
          emptyAction?.(),
        ),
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
            op.kind !== 'void' && !op.voided && op.productActive && canCorrect(op)
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-small',
                    'aria-label': `Corregir ${KIND_LABELS[op.kind].toLowerCase()} de ${op.productName}`,
                    onclick: () => openCorrectionModal({ operation: op, onDone: changed }),
                  },
                  'Corregir',
                )
              : null,
            can('inventory.void') && op.kind !== 'void' && !op.voided
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn btn-small',
                    onclick: () => openVoidModal({ operation: op, onDone: changed }),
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

// Sin conexión o con un error devuelve null y el filtro de usuario queda solo con Todos; el resto de la pantalla sigue.
async function branchUsers() {
  try {
    return (await api('/api/operations/users', { query: { branchId: session.branchId } })).items;
  } catch {
    return null;
  }
}

const userOptions = (users) => [{ value: null, label: 'Todos' }, ...(users ?? []).map((u) => ({ value: u.id, label: u.fullName }))];

export async function renderOperations(container) {
  const filters = loadListState('operations-filters', { kind: null, from: '', to: '', q: '', reason: null, userId: null, branchId: null });
  // Solo el usuario depende de la sucursal; búsqueda, tipo, motivo y fechas sirven en cualquiera.
  if (filters.branchId !== session.branchId) Object.assign(filters, { userId: null, branchId: session.branchId });
  const save = () => saveListState('operations-filters', filters);
  let users = await branchUsers();
  // Un usuario que no está en el selector no puede quedar filtrando la lista sin verse.
  if (!users?.some((u) => u.id === filters.userId)) filters.userId = null;
  save();
  const kind = createSelect({ options: KIND_OPTIONS, value: filters.kind, onChange: (v) => apply({ kind: v }) });
  const reasons = [...new Set([...session.me.entryReasons, ...session.me.outputReasons])];
  const reason = createSelect({
    options: [{ value: null, label: 'Todos' }, ...reasons.map((r) => ({ value: r, label: r }))],
    value: filters.reason,
    onChange: (v) => apply({ reason: v }),
  });
  const user = createSelect({ options: userOptions(users), value: filters.userId, onChange: (v) => apply({ userId: v }) });
  // Si la lista de usuarios no cargó, se vuelve a pedir cuando una carga de movimientos funciona.
  let usersRequest = null;
  function reloadUsers() {
    if (users || usersRequest) return;
    usersRequest = branchUsers().then((found) => {
      usersRequest = null;
      if (!found) return;
      users = found;
      user.setOptions(userOptions(found));
    });
  }
  const search = textInput({ value: filters.q, maxlength: 100, placeholder: 'Producto, código o lote' });
  search.setAttribute('type', 'search');
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => apply({ q: search.value }), 300);
  });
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

  function resetFilters() {
    clearTimeout(timer);
    search.value = '';
    for (const select of [kind, reason, user]) select.setValue(null);
    from.value = '';
    to.value = '';
    fromField.setError('');
    toField.setError('');
    apply({ kind: null, from: '', to: '', q: '', reason: null, userId: null });
    // El botón desaparece con el estado vacío; el foco pasa a Buscar para no quedar en la página.
    search.focus();
  }

  // Lo escrito en Buscar todavía no aplicado también entra en la descarga.
  function downloadOperations() {
    clearTimeout(timer);
    if (search.value !== filters.q) apply({ q: search.value });
    downloadCsv('/api/export/operations.csv', `movimientos-${today()}.csv`, current());
  }

  const current = () => ({
    kind: filters.kind,
    from: filters.from,
    to: filters.to,
    q: filters.q,
    reason: filters.reason,
    userId: filters.userId,
  });
  const hasFilters = () => Object.values(current()).some(Boolean);
  const list = operationsList({
    listKey: 'operations',
    getFilters: current,
    onLoaded: reloadUsers,
    emptyAction: () => (hasFilters() ? h('button', { type: 'button', class: 'btn', onclick: resetFilters }, 'Quitar filtros') : null),
    filtersEl: h(
      'div',
      { class: 'toolbar toolbar-grid' },
      field({ label: 'Buscar', control: search, className: 'field-search' }).el,
      field({ label: 'Tipo', control: kind }).el,
      field({ label: 'Motivo', control: reason }).el,
      field({ label: 'Usuario', control: user, className: 'field-row' }).el,
      h('div', { class: 'toolbar-pair' }, fromField.el, toField.el),
    ),
  });

  container.replaceChildren(
    pageHead(
      'Movimientos',
      'Entradas, salidas y anulaciones de esta sucursal. La descarga de movimientos usa los filtros de abajo.',
      h('button', { type: 'button', class: 'btn', onclick: downloadOperations }, 'Descargar movimientos (CSV)'),
      h(
        'button',
        { type: 'button', class: 'btn', onclick: () => downloadCsv('/api/export/inventory.csv', `inventario-${today()}.csv`) },
        'Descargar inventario (CSV)',
      ),
    ),
    list.el,
  );
  await list.load();
}
