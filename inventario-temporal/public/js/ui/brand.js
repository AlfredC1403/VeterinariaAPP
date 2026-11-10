import { h } from './dom.js';

// Herradura con corazón y huella, simplificada del logo no oficial (docs/marca). Es el mismo archivo que el favicon.
export function brandMark() {
  return h(
    'span',
    { class: 'brand' },
    h('img', { class: 'brand-logo', src: '/favicon.svg', alt: '', width: 64, height: 64 }),
    h('span', { class: 'brand-name' }, 'Veterinaria', h('br'), 'Castro'),
  );
}
