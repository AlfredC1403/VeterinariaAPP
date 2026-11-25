import { popoverAside, popoverLift, popoverShift, popoverSide } from '../shared/popover.js';

// Desplegable de los controles propios (select y calendario): se abre junto a `root`,
// no se sale de la pantalla ni del contenedor marcado con data-popover-bounds (el contenido del modal) y se cierra al hacer clic afuera.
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
    const viewportHeight = document.documentElement.clientHeight;
    popup.style.maxWidth = `${viewportWidth - 2 * gap}px`;
    const area = root.closest('[data-popover-bounds]')?.getBoundingClientRect();
    const bounds = area && {
      top: Math.max(0, area.top),
      bottom: Math.min(viewportHeight, area.bottom),
      left: Math.max(0, area.left),
      right: Math.min(viewportWidth, area.right),
    };
    const anchor = root.getBoundingClientRect();
    let box = popup.getBoundingClientRect();
    const offset = box.top - anchor.bottom;
    const side = popoverSide({
      anchorTop: anchor.top,
      anchorBottom: anchor.bottom,
      popupHeight: box.bottom - anchor.bottom,
      viewportHeight,
      gap,
      boundsTop: bounds?.top,
      boundsBottom: bounds?.bottom,
    });
    if (side === 'top') {
      popup.dataset.side = 'top';
      box = popup.getBoundingClientRect();
    }
    let shift = popoverShift({ anchorLeft: anchor.left, popupWidth: box.width, viewportWidth, gap });
    let lift = 0;
    // Fuera de un modal la página se desplaza para mostrarlo. Dentro, si no cabe arriba ni abajo,
    // va al lado del campo o, si tampoco hay lugar, se sube hasta quedar dentro del modal.
    if (bounds && (box.top < bounds.top + gap || box.bottom > bounds.bottom - gap)) {
      const aside = popoverAside({
        anchorLeft: anchor.left,
        anchorRight: anchor.right,
        popupWidth: box.width,
        boundsLeft: bounds.left,
        boundsRight: bounds.right,
        gap,
        offset,
      });
      if (aside !== null) {
        shift = aside;
        lift = anchor.top - box.top;
      }
      lift += popoverLift({
        popupTop: box.top + lift,
        popupBottom: box.bottom + lift,
        boundsTop: bounds.top,
        boundsBottom: bounds.bottom,
        gap,
      });
    }
    if (shift || lift) popup.style.translate = `${shift}px ${lift}px`;
  }

  function reveal() {
    popup.scrollIntoView({ block: 'nearest' });
  }

  function handleOutside(event) {
    if (detached()) return;
    if (!root.contains(event.target)) onOutside();
  }

  // Al desplazar el contenido del modal el desplegable se mueve con su campo y quedaría cortado: se vuelve
  // a ubicar, y si el campo salió de la vista se cierra, como un select del navegador.
  let scroller = null;
  function handleScroll() {
    if (detached()) return;
    const area = scroller.getBoundingClientRect();
    const anchor = root.getBoundingClientRect();
    if (anchor.bottom <= area.top || anchor.top >= area.bottom) onOutside();
    else place();
  }

  function hide() {
    popup.hidden = true;
    document.removeEventListener('mousedown', handleOutside, true);
    window.removeEventListener('resize', place);
    scroller?.removeEventListener('scroll', handleScroll);
    scroller = null;
  }

  return {
    // Se llama con el contenido ya dibujado: mide el alto real para decidir si abre hacia arriba.
    show() {
      popup.hidden = false;
      place();
      reveal();
      document.addEventListener('mousedown', handleOutside, true);
      window.addEventListener('resize', place);
      scroller = root.closest('[data-popover-bounds]');
      scroller?.addEventListener('scroll', handleScroll, { passive: true });
    },
    hide,
    place,
    reveal,
  };
}
