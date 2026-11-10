import { popoverShift, popoverSide } from '../shared/popover.js';

// Desplegable de los controles propios (select y calendario): se abre junto a `root`,
// no se sale de la pantalla y se cierra al hacer clic afuera.
export function createPopover({ root, popup, onOutside }) {
  // Si la pantalla cambió con el desplegable abierto, `root` ya no está en la página y las escuchas se quitan.
  function detached() {
    if (root.isConnected) return false;
    hide();
    return true;
  }

  function place() {
    if (detached()) return;
    popup.style.translate = '';
    delete popup.dataset.side;
    // El margen con el borde lo da scroll-margin en el CSS, ya convertido a px por el navegador.
    const gap = parseFloat(getComputedStyle(popup).scrollMarginLeft) || 0;
    const viewportWidth = document.documentElement.clientWidth;
    popup.style.maxWidth = `${viewportWidth - 2 * gap}px`;
    const anchor = root.getBoundingClientRect();
    const box = popup.getBoundingClientRect();
    const side = popoverSide({
      anchorTop: anchor.top,
      anchorBottom: anchor.bottom,
      popupHeight: box.bottom - anchor.bottom,
      viewportHeight: document.documentElement.clientHeight,
      gap,
    });
    if (side === 'top') popup.dataset.side = 'top';
    const shift = popoverShift({ anchorLeft: anchor.left, popupWidth: box.width, viewportWidth, gap });
    if (shift) popup.style.translate = `${shift}px 0`;
  }

  function reveal() {
    popup.scrollIntoView({ block: 'nearest' });
  }

  function handleOutside(event) {
    if (detached()) return;
    if (!root.contains(event.target)) onOutside();
  }

  function hide() {
    popup.hidden = true;
    document.removeEventListener('mousedown', handleOutside, true);
    window.removeEventListener('resize', place);
  }

  return {
    // Se llama con el contenido ya dibujado: mide el alto real para decidir si abre hacia arriba.
    show() {
      popup.hidden = false;
      place();
      reveal();
      document.addEventListener('mousedown', handleOutside, true);
      window.addEventListener('resize', place);
    },
    hide,
    place,
    reveal,
  };
}
