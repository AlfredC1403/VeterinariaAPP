import { h } from './dom.js';

// Estados de una pantalla o lista (RD-23). El de "sin conexión" no hace falta: nada depende de internet (excepción
// registrada en docs/excepciones.md).

export function loadingState(text = 'Cargando...') {
  return h('div', { class: 'state', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('p', {}, text));
}

// Vacío con la acción que lo llena: { label, onClick } se dibuja como botón; un elemento se pone tal cual.
export function emptyState({ message, action }) {
  const button =
    action && !(action instanceof Node)
      ? h('button', { type: 'button', class: 'btn btn-primary', onclick: action.onClick }, action.label)
      : action;
  return h('div', { class: 'state' }, h('p', {}, message), button ?? null);
}

// Error con qué hacer. El detalle técnico ya fue al log: aquí solo va qué pasó y el botón para reintentar (RD-22).
export function errorState({
  message = 'No se pudo cargar la información. Intentar de nuevo; si se repite, avisar a soporte técnico.',
  retry,
} = {}) {
  return h(
    'div',
    { class: 'state state-error', role: 'alert' },
    h('p', {}, message),
    retry ? h('button', { type: 'button', class: 'btn', onclick: retry }, 'Intentar de nuevo') : null,
  );
}
