import { h } from '../ui/dom.js';

// Lo que se ve cuando una pantalla no pudo abrir: qué pasó y qué hacer, sin detalle técnico (RD-22, RD-35).
export function renderScreenError(main, { retry }) {
  main.replaceChildren(
    h(
      'section',
      { class: 'panel', role: 'alert' },
      h('h1', {}, 'No se pudo abrir esta pantalla'),
      h('p', {}, 'Lo que ya estaba guardado no se perdió. Intentar de nuevo; si se repite, avisar a soporte técnico.'),
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = '#/inicio') }, 'Volver a Inicio'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: retry }, 'Intentar de nuevo'),
      ),
    ),
  );
}
