// Desplazamiento horizontal (px) que alinea el desplegable con el campo sin dejarlo a menos de `gap` de un borde.
export function popoverShift({ anchorLeft, popupWidth, viewportWidth, gap }) {
  const maxLeft = viewportWidth - gap - popupWidth;
  const left = Math.max(gap, Math.min(anchorLeft, maxLeft));
  return left - anchorLeft;
}

// Abre hacia arriba solo si debajo no cabe y arriba sí; así la página no crece al abrir un desplegable al pie.
// Dentro de un modal, `boundsTop` y `boundsBottom` son los bordes visibles del modal en vez de los de la pantalla.
export function popoverSide({ anchorTop, anchorBottom, popupHeight, viewportHeight, gap, boundsTop = 0, boundsBottom = viewportHeight }) {
  const fitsBelow = popupHeight <= boundsBottom - gap - anchorBottom;
  const fitsAbove = popupHeight <= anchorTop - boundsTop - gap;
  return !fitsBelow && fitsAbove ? 'top' : 'bottom';
}

// Desplazamiento vertical (px) que mete el desplegable entre los bordes del modal cuando no cabe ni arriba
// ni abajo del campo. Si es más alto que el modal, queda pegado arriba para que se vea su encabezado.
export function popoverLift({ popupTop, popupBottom, boundsTop, boundsBottom, gap }) {
  const lift = Math.min(0, boundsBottom - gap - popupBottom);
  return Math.max(lift, Math.min(0, boundsTop + gap - popupTop));
}

// Desplazamiento horizontal (px) que pone el desplegable al lado del campo, a la derecha o si no a la
// izquierda, cuando arriba y abajo no cabe. null si tampoco cabe al lado.
export function popoverAside({ anchorLeft, anchorRight, popupWidth, boundsLeft, boundsRight, gap, offset }) {
  if (anchorRight + offset + popupWidth <= boundsRight - gap) return anchorRight + offset - anchorLeft;
  if (anchorLeft - offset - popupWidth >= boundsLeft + gap) return -offset - popupWidth;
  return null;
}
