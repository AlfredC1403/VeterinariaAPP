import { h } from './dom.js';

// Logo oficial del cliente. El nombre ya está dibujado en él, así que no va texto aparte. Origen en docs/marca.
export function brandMark() {
  return h(
    'span',
    { class: 'brand' },
    h('img', { class: 'brand-logo', src: '/img/logo.svg', alt: 'Veterinaria Castro', width: 1280, height: 944 }),
  );
}
