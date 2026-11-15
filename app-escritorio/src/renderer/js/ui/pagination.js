import { h } from './dom.js';
import { createSelect } from './select.js';
import { PAGE_SIZES, pageInfo } from '../shared/pagination.js';
import { formatCount } from '../shared/format.js';

// Control que se usó por última vez. La pantalla redibuja la paginación en onChange, a veces después de consultar la
// base, y la paginación nueva le devuelve el foco a ese control para seguir con el teclado.
let pendingFocus = null;

// Paginación de una lista (RD-18, RD-19): Anterior, Siguiente y registros por página (10, 25 o 50).
// onChange recibe { page, pageSize }; al cambiar el tamaño vuelve a la página 1.
export function pagination({ total, page, pageSize, onChange }) {
  const info = pageInfo({ total, page, pageSize });
  const change = (control, state) => {
    pendingFocus = control;
    onChange(state);
  };
  const size = createSelect({
    ariaLabel: 'Registros por página',
    options: PAGE_SIZES.map((n) => ({ value: n, label: String(n) })),
    value: info.pageSize,
    onChange: (value) => change('size', { page: 1, pageSize: value }),
  });
  const previous = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-small',
      disabled: info.page <= 1,
      onclick: () => change('previous', { page: info.page - 1, pageSize: info.pageSize }),
    },
    'Anterior',
  );
  const next = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-small',
      disabled: info.page >= info.pages,
      onclick: () => change('next', { page: info.page + 1, pageSize: info.pageSize }),
    },
    'Siguiente',
  );
  const nav = h(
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
      previous,
      h('span', { class: 'small' }, `Página ${formatCount(info.page)} de ${formatCount(info.pages)}`),
      next,
    ),
    h('div', { class: 'pagination-size' }, h('span', { class: 'small', 'aria-hidden': 'true' }, 'Por página'), size.el),
  );

  const restore = pendingFocus;
  pendingFocus = null;
  if (restore) {
    // En la última página Siguiente queda desactivado y el foco pasa a Anterior, y al revés en la primera.
    const targets = { size: [size.trigger], next: [next, previous], previous: [previous, next] }[restore];
    requestAnimationFrame(() => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (nav.isConnected && lost) targets.find((el) => !el.disabled)?.focus();
    });
  }

  // Una página que ya no existe (se borraron registros o cambió el filtro): la pantalla consulta la que se muestra.
  if (info.page !== page || info.pageSize !== pageSize) queueMicrotask(() => onChange({ page: info.page, pageSize: info.pageSize }));
  return nav;
}
