import { h } from './dom.js';
import { can } from '../state.js';

export function loadingState(text = 'Cargando...') {
  return h('div', { class: 'state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('p', {}, text));
}

export function emptyState(text, action) {
  return h('div', { class: 'state' }, h('p', {}, text), action ?? null);
}

// Error con qué hacer. Si no hay conexión lo dice así.
export function errorState(error, retry) {
  const offline = error?.offline;
  return h(
    'div',
    { class: 'state state-error', role: 'alert' },
    h(
      'p',
      {},
      offline
        ? `Sin conexión con el servidor. Esta pantalla necesita internet${can('inventory.entry') || can('inventory.output') ? '; las entradas y salidas se pueden registrar igual' : ''}.`
        : error?.message || 'No se pudo cargar la información.',
    ),
    retry ? h('button', { type: 'button', class: 'btn', onclick: retry }, 'Volver a intentar') : null,
  );
}
