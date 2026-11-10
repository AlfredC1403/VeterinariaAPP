// Desplazamiento horizontal (px) que alinea el desplegable con el campo sin dejarlo a menos de `gap` de un borde.
export function popoverShift({ anchorLeft, popupWidth, viewportWidth, gap }) {
  const maxLeft = viewportWidth - gap - popupWidth;
  const left = Math.max(gap, Math.min(anchorLeft, maxLeft));
  return left - anchorLeft;
}

// Abre hacia arriba solo si debajo no cabe y arriba sí; así la página no crece al abrir un desplegable al pie.
export function popoverSide({ anchorTop, anchorBottom, popupHeight, viewportHeight, gap }) {
  const fitsBelow = popupHeight <= viewportHeight - gap - anchorBottom;
  const fitsAbove = popupHeight <= anchorTop - gap;
  return !fitsBelow && fitsAbove ? 'top' : 'bottom';
}
