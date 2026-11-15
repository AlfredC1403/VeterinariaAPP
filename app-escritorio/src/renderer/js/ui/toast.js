import { h } from './dom.js';

let region;

function getRegion() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(region);
  }
  return region;
}

// Aviso breve. Los de error se quedan hasta tocar Cerrar. Un aviso con `key` reemplaza al anterior con la misma clave en
// vez de apilarse.
export function toast(message, { type = 'info', duration = 4000, key = null } = {}) {
  const container = getRegion();
  if (key) container.querySelector(`[data-key="${CSS.escape(key)}"]`)?.remove();
  const item = h(
    'div',
    { class: `toast${type === 'error' ? ' toast-error' : ''}`, dataset: key ? { key } : {} },
    h('span', {}, message),
    h('button', { type: 'button', onclick: () => item.remove() }, 'Cerrar'),
  );
  container.append(item);
  if (type !== 'error') setTimeout(() => item.remove(), duration);
}
