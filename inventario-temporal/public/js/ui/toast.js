import { h } from './dom.js';

let region;

function getRegion() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(region);
  }
  return region;
}

// Aviso breve. Los de error se quedan hasta que se cierran.
export function toast(message, { type = 'info', duration = 4000 } = {}) {
  const close = () => item.remove();
  const item = h(
    'div',
    { class: `toast${type === 'error' ? ' toast-error' : ''}` },
    h('span', {}, message),
    h('button', { type: 'button', onclick: close }, 'Cerrar'),
  );
  getRegion().append(item);
  if (type !== 'error') setTimeout(close, duration);
}
