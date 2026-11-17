import { h } from './dom.js';

let region;

function pageRegion() {
  if (!region) {
    region = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(region);
  }
  return region;
}

// Con un modal abierto los avisos van dentro de él: afuera el lector de pantalla no los lee y el fondo los tapa.
function getRegion() {
  return document.querySelector('.modal-backdrop .modal-toasts') ?? pageRegion();
}

// Al abrir un modal, los avisos que ya estaban en pantalla pasan a su interior; al cerrarlo, vuelven.
export function moveToastsInto(container) {
  if (region) container.append(...region.children);
}

export function moveToastsOut(container) {
  if (container.children.length) pageRegion().append(...container.children);
}

// Aviso breve. Los de error se quedan hasta tocar Cerrar. Un aviso con `key` reemplaza al anterior con la misma clave en
// vez de apilarse.
export function toast(message, { type = 'info', duration = 4000, key = null } = {}) {
  const container = getRegion();
  if (key) dismissToast(key);
  const item = h(
    'div',
    { class: `toast${type === 'error' ? ' toast-error' : ''}`, dataset: key ? { key } : {} },
    h('span', {}, message),
    h('button', { type: 'button', onclick: () => item.remove() }, 'Cerrar'),
  );
  container.append(item);
  if (type !== 'error') setTimeout(() => item.remove(), duration);
}

// Quita el aviso con esa clave, si sigue a la vista: el problema que nombraba ya se resolvió.
export function dismissToast(key) {
  document.querySelector(`.toast[data-key="${CSS.escape(key)}"]`)?.remove();
}
