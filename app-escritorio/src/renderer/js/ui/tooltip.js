import { h, uid } from './dom.js';
import { popoverShift } from '../shared/popover.js';

// Texto de ayuda que aparece debajo de `target` al pasar el mouse o al llegar con Tab (RD-20), en lugar del title del
// navegador. Esc lo oculta sin mover el foco. Devuelve el envoltorio que se pone en la pantalla en lugar de target.
export function withTooltip(target, text) {
  const id = uid('tooltip');
  const box = h('span', { class: 'tooltip-box' }, text);
  const tip = h('span', { class: 'tooltip', role: 'tooltip', id, hidden: true }, box);
  const wrap = h('span', { class: 'tooltip-wrap' }, target, tip);
  target.setAttribute('aria-describedby', [target.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));

  function onEscape(event) {
    // Si la pantalla cambió con el tooltip a la vista, la escucha se quita y la tecla sigue su camino.
    if (!wrap.isConnected) {
      hide();
      return;
    }
    if (event.key !== 'Escape') return;
    // Si el tooltip estaba a la vista, el Esc solo lo oculta y no cierra el modal de atrás.
    event.stopPropagation();
    hide();
  }

  function show() {
    if (!tip.hidden) return;
    tip.hidden = false;
    tip.style.translate = '';
    const gap = parseFloat(getComputedStyle(tip).scrollMarginLeft) || 0;
    const rect = tip.getBoundingClientRect();
    const shift = popoverShift({ anchorLeft: rect.left, popupWidth: rect.width, viewportWidth: document.documentElement.clientWidth, gap });
    if (shift) tip.style.translate = `${shift}px 0`;
    document.addEventListener('keydown', onEscape, true);
  }

  function hide() {
    tip.hidden = true;
    document.removeEventListener('keydown', onEscape, true);
  }

  // El tooltip queda dentro del envoltorio: el mouse puede pasar del botón al texto sin que se cierre.
  wrap.addEventListener('mouseenter', show);
  wrap.addEventListener('mouseleave', () => {
    if (!wrap.contains(document.activeElement) || !target.matches(':focus-visible')) hide();
  });
  target.addEventListener('focus', () => {
    if (target.matches(':focus-visible')) show();
  });
  target.addEventListener('blur', hide);
  return wrap;
}
