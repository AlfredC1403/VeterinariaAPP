import { h } from './dom.js';

let region;

function pageRegion() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(region);
  }
  return region;
}

// Con un modal abierto los avisos van dentro de él, sin flotar, para no tapar sus botones.
function getRegion() {
  return document.querySelector('.modal-backdrop:not([hidden]) .modal-toasts') ?? pageRegion();
}

// Al abrir un modal, los avisos que ya estaban en pantalla pasan a su interior; al cerrarlo, vuelven.
export function moveToastsInto(container) {
  if (region) container.append(...region.children);
}

export function moveToastsOut(container) {
  if (container.children.length) pageRegion().append(...container.children);
}

// Al volver a la pantalla de entrada no quedan avisos de la sesión anterior.
export function clearToasts() {
  region?.replaceChildren();
}

export function dismissToast(key) {
  getRegion().querySelector(`[data-key="${key}"]`)?.remove();
}

// Aviso breve. Los de error se quedan hasta que se cierran. Un aviso con `key` reemplaza
// al anterior con la misma clave en vez de apilarse.
export function toast(message, { type = 'info', duration = 4000, key = null } = {}) {
  const close = () => item.remove();
  if (key) dismissToast(key);
  const item = h(
    'div',
    { class: `toast${type === 'error' ? ' toast-error' : ''}`, dataset: key ? { key } : {} },
    h('span', {}, message),
    h('button', { type: 'button', onclick: close }, 'Cerrar'),
  );
  getRegion().append(item);
  if (type !== 'error') setTimeout(close, duration);
}
