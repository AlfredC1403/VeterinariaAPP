// Piezas que comparten las pantallas de los bocetos, armadas con los componentes de la web temporal.
import { h } from '../../../inventario-temporal/public/js/ui/dom.js';
import { pagination } from '../../../inventario-temporal/public/js/ui/pagination.js';
import { formatMoney, formatQuantityWithUnit } from '../../../inventario-temporal/public/js/shared/format.js';
import { EXPIRY_LABELS, expiryStatus } from '../../../inventario-temporal/public/js/shared/expiry.js';
import { DEFAULT_PAGE_SIZE } from '../../../inventario-temporal/public/js/shared/constants.js';
import { TODAY, items, settings } from './data.js';

export const money = (cents) => formatMoney(cents);
export const ZERO_PRICE = 'El precio tiene que ser mayor que 0.';
export const qty = (milli, unit) => formatQuantityWithUnit(milli, unit);

export function pageHead(title, subtitle, ...buttons) {
  const actions = buttons.filter(Boolean);
  return h(
    'div',
    { class: 'page-head' },
    h('div', {}, h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
    actions.length ? h('div', { class: 'actions' }, actions) : null,
  );
}

export function itemById(id) {
  return items.find((i) => i.id === id);
}

// Un producto marcado así se maneja por fracción de su unidad base: libras de un saco, pastillas de una caja.
export const baseAllowsFraction = (item) => item.kind !== 'service' && (item.fraction ?? ['libra', 'pastilla'].includes(item.baseUnit));

// Se vende por fracción solo la unidad base; una caja o un saco van enteros.
export function allowsFraction(item, unitKey) {
  const unit = item.kind === 'service' ? null : item.saleUnits.find((u) => u.key === unitKey);
  return unit?.factor === 1000 && baseAllowsFraction(item);
}

export function stockOf(item) {
  return item.kind === 'service' ? null : item.lots.reduce((sum, l) => sum + l.qty, 0);
}

export function lotStatus(lot) {
  return expiryStatus(lot.expiresOn, TODAY, settings);
}

// El estado del producto es el de su lote con existencia que vence antes.
export function itemExpiry(item) {
  const lots = item.lots.filter((l) => l.qty > 0 && l.expiresOn).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  if (!lots.length) return { status: 'none', expiresOn: null };
  return { status: lotStatus(lots[0]), expiresOn: lots[0].expiresOn };
}

export function expiryChip(status, expiresOn) {
  const label = EXPIRY_LABELS[status];
  return h('span', { class: `chip chip-${status}` }, expiresOn && status !== 'none' ? `${label}: ${expiresOn}` : label);
}

export function stockChip(item) {
  const stock = stockOf(item);
  if (stock <= 0) return h('span', { class: 'chip chip-low' }, 'Agotado');
  if (stock <= settings.minQty) return h('span', { class: 'chip chip-low' }, 'Por acabarse');
  return null;
}

export function dataTable({ caption, columns, rows, onRowClick, rowClass }) {
  const thead = h(
    'thead',
    {},
    h(
      'tr',
      {},
      columns.map((c) => h('th', { scope: 'col', class: c.num ? 'num' : null }, c.label)),
    ),
  );
  const tbody = h(
    'tbody',
    {},
    rows.map((row) => {
      const tr = h(
        'tr',
        { class: [onRowClick ? 'row-link' : '', rowClass?.(row) ?? ''].join(' ').trim() || null },
        columns.map((c) => h('td', { 'data-label': c.label, class: c.num ? 'num' : null }, c.render(row))),
      );
      if (onRowClick) {
        tr.addEventListener('click', (event) => {
          if (event.target.closest('button, a')) return;
          onRowClick(row);
        });
      }
      return tr;
    }),
  );
  return h(
    'div',
    { class: 'table-wrap' },
    h('table', { class: 'responsive' }, caption ? h('caption', { class: 'visually-hidden' }, caption) : null, thead, tbody),
  );
}

// Tabla paginada (RD-18, RD-19). `state` guarda página y tamaño para conservarlos al volver de un detalle.
export function pagedTable({ state, rows, empty, ...table }) {
  const holder = h('div', { class: 'stack' });
  state.pageSize ??= DEFAULT_PAGE_SIZE;
  state.page ??= 1;
  function render() {
    if (!rows.length) {
      holder.replaceChildren(empty);
      return;
    }
    const pages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * state.pageSize;
    holder.replaceChildren(
      dataTable({ ...table, rows: rows.slice(start, start + state.pageSize) }),
      pagination({
        total: rows.length,
        page: state.page,
        pageSize: state.pageSize,
        pages,
        onChange: (next) => {
          Object.assign(state, next);
          render();
        },
      }),
    );
  }
  render();
  return holder;
}

// Un aviso sin campos enfocaría Cancelar: se enfoca la acción para seguir solo con Enter (RD-24).
export const focusSubmit = (modal) => modal?.root.querySelector('button[type="submit"]')?.focus();

export function emptyState(text, action) {
  return h('div', { class: 'state' }, h('p', {}, text), action ?? null);
}

// Línea de resumen: etiqueta a la izquierda, monto a la derecha.
export function summaryRow(label, value, { strong = false } = {}) {
  return h('div', { class: `sum-row${strong ? ' sum-strong' : ''}` }, h('span', {}, label), h('span', { class: 'num' }, value));
}

// Aviso de los bocetos: lo que en la app hace otra cosa que aquí no se puede mostrar.
export function sketchNote(text) {
  return h('p', { class: 'sketch-note' }, text);
}
