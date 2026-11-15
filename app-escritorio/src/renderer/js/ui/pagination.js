import { h } from './dom.js';
import { createSelect } from './select.js';
import { PAGE_SIZES, pageInfo } from '../shared/pagination.js';
import { formatCount } from '../shared/format.js';

// Paginación de una lista (RD-18, RD-19): Anterior, Siguiente y registros por página (10, 25 o 50).
// onChange recibe { page, pageSize }; al cambiar el tamaño vuelve a la página 1.
export function pagination({ total, page, pageSize, onChange }) {
  const info = pageInfo({ total, page, pageSize });
  const size = createSelect({
    ariaLabel: 'Registros por página',
    options: PAGE_SIZES.map((n) => ({ value: n, label: String(n) })),
    value: info.pageSize,
    onChange: (value) => onChange({ page: 1, pageSize: value }),
  });
  const go = (target) => () => onChange({ page: target, pageSize: info.pageSize });
  return h(
    'nav',
    { class: 'pagination', 'aria-label': 'Paginación' },
    h(
      'p',
      { class: 'muted small' },
      info.total === 0 ? 'Sin registros' : `${formatCount(info.from)} a ${formatCount(info.to)} de ${formatCount(info.total)}`,
    ),
    h(
      'div',
      { class: 'pagination-pages' },
      h('button', { type: 'button', class: 'btn btn-small', disabled: info.page <= 1, onclick: go(info.page - 1) }, 'Anterior'),
      h('span', { class: 'small' }, `Página ${formatCount(info.page)} de ${formatCount(info.pages)}`),
      h('button', { type: 'button', class: 'btn btn-small', disabled: info.page >= info.pages, onclick: go(info.page + 1) }, 'Siguiente'),
    ),
    h('div', { class: 'pagination-size' }, h('span', { class: 'small', 'aria-hidden': 'true' }, 'Por página'), size.el),
  );
}
