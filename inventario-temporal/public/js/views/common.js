import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { session } from '../state.js';
import { formatDate, formatDateTime, formatMoney, formatQuantityWithUnit, todayLocal } from '../shared/format.js';
import { EXPIRY_LABELS } from '../shared/expiry.js';

const tz = () => session.me?.timeZone;
export const money = (cents) => formatMoney(cents);
export const qty = (milli, unit) => formatQuantityWithUnit(milli, unit);
export const date = (value) => formatDate(value, tz());
export const dateTime = (value) => formatDateTime(value, tz());
// Se calcula en cada uso: una sesión abierta pasada la medianoche ya está en el día siguiente.
export const today = () => (session.me ? todayLocal(session.me.timeZone) : undefined);

export function expiryChip(status, expiresOn) {
  const label = EXPIRY_LABELS[status] ?? EXPIRY_LABELS.none;
  return h('span', { class: `chip chip-${status}` }, expiresOn && status !== 'none' ? `${label}: ${expiresOn}` : label);
}

export function pageHead(title, subtitle, ...buttons) {
  const actions = buttons.filter(Boolean);
  return h(
    'div',
    { class: 'page-head' },
    h('div', {}, h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
    actions.length ? h('div', { class: 'actions' }, actions) : null,
  );
}

// Tabla con encabezado fijo; en pantallas angostas cada fila se apila con su etiqueta.
// Una columna con `sortKey` lleva un botón en el encabezado; `sort` es el orden actual y `onSort` recibe la clave.
export function dataTable({ caption, columns, rows, onRowClick, rowClass, sort, onSort }) {
  const header = (c) => {
    if (!c.sortKey || !onSort) return c.label;
    const active = sort?.sort === c.sortKey;
    return h(
      'button',
      { type: 'button', class: 'th-sort', 'data-sort-key': c.sortKey, onclick: () => onSort(c.sortKey) },
      c.label,
      active ? icon(sort.dir === 'desc' ? 'chevronDown' : 'chevronUp', 'icon th-sort-icon') : null,
    );
  };
  const ariaSort = (c) => {
    if (!c.sortKey || !onSort) return null;
    if (sort?.sort !== c.sortKey) return 'none';
    return sort.dir === 'desc' ? 'descending' : 'ascending';
  };
  const thead = h(
    'thead',
    {},
    h(
      'tr',
      {},
      columns.map((c) => h('th', { scope: 'col', class: c.num ? 'num' : null, 'aria-sort': ariaSort(c) }, header(c))),
    ),
  );
  const tbody = h(
    'tbody',
    {},
    rows.map((row) => {
      const tr = h(
        'tr',
        { class: [onRowClick ? 'row-link' : '', rowClass?.(row) ?? ''].join(' ').trim() || null },
        columns.map((c) => h('td', { 'data-label': c.label, class: c.num ? 'num' : c.className }, c.render(row))),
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

export function rowLink(href, text) {
  return h('a', { href, class: 'cell-title' }, text);
}
