import { h } from './dom.js';
import { icon } from './icons.js';

// Logo del diseño aprobado: caballo y perro sobre un círculo crema, con el nombre en Rye.
export function brandMark() {
  return h(
    'span',
    { class: 'brand' },
    h('span', { class: 'brand-logo', 'aria-hidden': 'true' }, icon('horse', 'brand-horse'), icon('dog', 'brand-dog')),
    h('span', { class: 'brand-name' }, 'Veterinaria', h('br'), 'Castro'),
  );
}
