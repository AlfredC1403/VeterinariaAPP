import { h } from './dom.js';
import { createSelect } from './select.js';
import { PAGE_SIZES } from '../shared/constants.js';

// Paginación con tamaños 10, 25 y 50 (RD-19).
export function pagination({ total, page, pageSize, pages, onChange }) {
  const size = createSelect({
    ariaLabel: 'Registros por página',
    options: PAGE_SIZES.map((n) => ({ value: n, label: String(n) })),
    value: pageSize,
    onChange: (value) => onChange({ page: 1, pageSize: value }),
  });
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return h(
    'nav',
    { class: 'pagination', 'aria-label': 'Paginación' },
    h('p', { class: 'muted small' }, total === 0 ? 'Sin registros' : `${from} a ${to} de ${total}`),
    h(
      'div',
      { class: 'pagination-pages' },
      h(
        'button',
        { type: 'button', class: 'btn btn-small', disabled: page <= 1, onclick: () => onChange({ page: page - 1, pageSize }) },
        'Anterior',
      ),
      h('span', { class: 'small' }, `Página ${page} de ${pages}`),
      h(
        'button',
        { type: 'button', class: 'btn btn-small', disabled: page >= pages, onclick: () => onChange({ page: page + 1, pageSize }) },
        'Siguiente',
      ),
    ),
    h('div', { class: 'pagination-size' }, h('span', { class: 'small' }, 'Por página'), size.el),
  );
}
