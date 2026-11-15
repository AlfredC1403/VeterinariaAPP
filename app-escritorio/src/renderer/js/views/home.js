import { h } from '../ui/dom.js';

export function renderHome(main) {
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Inicio')),
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'home-status' },
      h('h2', { id: 'home-status' }, 'Base de la aplicación lista'),
      h('p', {}, 'Los datos se guardan en esta computadora y la aplicación funciona sin internet.'),
      h('p', { class: 'muted' }, 'Venta, inventario, caja y reportes se agregan en las próximas versiones.'),
    ),
  );
}
