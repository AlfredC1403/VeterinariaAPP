import { h } from './dom.js';
import { confirmDialog } from './modal.js';
import { showError } from '../errors.js';

// Lista, fila y posición del botón que se usó. La lista se redibuja después de guardar y restoreRowFocus pone el foco
// en el botón de esa misma posición: Desactivar pasa a ser Activar en el mismo lugar.
let pendingFocus = null;

// Botones en la fila y no un menú: un desplegable dentro de la tabla, que se desplaza, quedaría cortado.
// compact: aunque tenga tres botones, con poco ancho se apilan en vez de ensanchar la tabla.
export function rowActions(rowId, buttons, { compact = false } = {}) {
  return h('div', { class: `row-actions${compact ? ' row-actions-compact' : ''}`, 'data-row-id': String(rowId) }, buttons);
}

// subject es el nombre de la fila: el lector de pantalla oye "Desactivar: Medicinas" y no solo "Desactivar".
export function rowButton(label, subject, onClick, { danger = false } = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: `btn btn-small${danger ? ' btn-danger' : ''}`,
      'aria-label': `${label}: ${subject}`,
      onclick: (event) => onClick(event.currentTarget),
    },
    label,
  );
}

export function keepRowFocus(button) {
  const row = button.closest('.row-actions');
  if (!row) return;
  pendingFocus = { list: row.closest('.list-results'), rowId: row.dataset.rowId, index: [...row.children].indexOf(button) };
}

// container es el .list-results que se redibujó: dos listas en la misma pantalla pueden tener filas con el mismo id.
// Solo actúa si el foco se perdió al redibujar. Si la fila ya no está en la página, el foco va a fallback.
export function restoreRowFocus(container, fallback) {
  if (pendingFocus?.list !== container) return;
  const { rowId, index } = pendingFocus;
  pendingFocus = null;
  if (document.activeElement && document.activeElement !== document.body) return;
  const row = [...container.querySelectorAll('.row-actions')].find((el) => el.dataset.rowId === rowId);
  (row?.children[index] ?? row?.firstElementChild ?? fallback)?.focus();
}

// Activar o desactivar desde la fila. confirm son las opciones de confirmDialog, o null si no hace falta confirmar.
// Un doble clic manda un solo pedido (RD-30): tras guardar, el botón sigue inactivo hasta que done redibuja la lista.
export async function runRowAction(button, { confirm = null, action, done }) {
  if (button.getAttribute('aria-disabled')) return;
  button.setAttribute('aria-disabled', 'true');
  if (confirm && !(await confirmDialog(confirm))) {
    button.removeAttribute('aria-disabled');
    return;
  }
  try {
    await action();
  } catch (error) {
    showError(error);
    button.removeAttribute('aria-disabled');
    return;
  }
  keepRowFocus(button);
  done();
}
