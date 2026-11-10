// Desplazamiento horizontal (px) que deja un desplegable dentro de la pantalla.
// Por defecto se alinea con el borde izquierdo del campo; si no cabe, se corre hacia la izquierda
// y nunca queda a menos de `gap` del borde.
export function popoverShift({ anchorLeft, popupWidth, viewportWidth, gap }) {
  const maxLeft = viewportWidth - gap - popupWidth;
  const left = Math.max(gap, Math.min(anchorLeft, maxLeft));
  return left - anchorLeft;
}

// Convierte '1rem' o '16px' a píxeles.
export function lengthToPx(value, rootFontSize) {
  const text = String(value ?? '').trim();
  const number = parseFloat(text);
  if (!Number.isFinite(number)) return 0;
  return text.endsWith('rem') ? number * rootFontSize : number;
}
