import { lengthToPx, popoverShift } from '../shared/popover.js';

// Desplegable de los controles propios (select y calendario): se abre debajo de `root`,
// no se sale de la pantalla y se cierra al hacer clic afuera.
export function createPopover({ root, popup, onOutside }) {
  function place() {
    popup.style.translate = '';
    const viewportWidth = document.documentElement.clientWidth;
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const gap = lengthToPx(getComputedStyle(popup).getPropertyValue('--popover-viewport-gap'), rootFontSize);
    popup.style.maxWidth = `${viewportWidth - 2 * gap}px`;
    const shift = popoverShift({
      anchorLeft: root.getBoundingClientRect().left,
      popupWidth: popup.getBoundingClientRect().width,
      viewportWidth,
      gap,
    });
    if (shift) popup.style.translate = `${shift}px 0`;
  }

  function handleOutside(event) {
    if (!root.contains(event.target)) onOutside();
  }

  return {
    show() {
      popup.hidden = false;
      place();
      popup.scrollIntoView({ block: 'nearest' });
      document.addEventListener('mousedown', handleOutside, true);
      window.addEventListener('resize', place);
    },
    hide() {
      popup.hidden = true;
      document.removeEventListener('mousedown', handleOutside, true);
      window.removeEventListener('resize', place);
    },
  };
}
