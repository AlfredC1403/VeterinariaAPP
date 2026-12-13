import { normalizeText } from './text.js';
import { can } from './permissions.js';

// Lo que muestra el globo cuando lo señalado todavía no está en pantalla.
export const TARGET_MISSING = 'Lo que señala este paso aparece al hacer el paso anterior.';

// Atajos del recorrido. Van con Alt para no chocar con los de Vender ni con Esc, que cierra las ventanas.
export const TOUR_KEYS = [
  ['Alt+Flecha derecha', 'Paso siguiente'],
  ['Alt+Flecha izquierda', 'Paso anterior'],
  ['Alt+S', 'Salir del recorrido'],
];

export function tourKeyAction({ key, altKey = false, ctrlKey = false, metaKey = false, shiftKey = false }) {
  if (!altKey || ctrlKey || metaKey || shiftKey) return null;
  if (key === 'ArrowRight') return 'next';
  if (key === 'ArrowLeft') return 'previous';
  if (key === 's' || key === 'S') return 'exit';
  return null;
}

// Índice del paso al que lleva la acción. null en next desde el último: el recorrido termina.
export function moveStep(index, count, action) {
  if (action === 'next') return index + 1 < count ? index + 1 : null;
  if (action === 'previous') return Math.max(index - 1, 0);
  return index;
}

export const stepLabel = (index, count) => `Paso ${index + 1} de ${count}`;

// Texto con el que se compara un elemento: sin mayúsculas, tildes ni espacios de más.
export function textMatches(actual, expected) {
  return normalizeText(actual).replace(/\s+/g, ' ').trim().startsWith(normalizeText(expected).replace(/\s+/g, ' ').trim());
}

// El paso es de otra pantalla si tiene screen y la dirección no coincide.
export const onScreen = (step, hash) => !step.screen || new RegExp(step.screen).test(hash);

// permissions: lo que hace falta para la tarea. Quien no lo tiene no ve el botón del recorrido.
export const canTakeTour = (user, tour) => tour.permissions.every((permission) => can(user, permission));

// Posición del globo: debajo de lo señalado, si no cabe arriba, y si tampoco, al costado. Sin nada señalado, abajo a la
// derecha. Nunca sale de la ventana. Rectángulos con top, left, width y height; el resultado dice el lado elegido.
export function placeBubble({ target, bubble, viewport, gap }) {
  const clamp = (value, max) => Math.min(Math.max(value, gap), Math.max(max, gap));
  const maxLeft = viewport.width - bubble.width - gap;
  const maxTop = viewport.height - bubble.height - gap;
  const bottom = target ? target.top + target.height : 0;
  const right = target ? target.left + target.width : 0;
  // Lo señalado fuera de la ventana, por ejemplo tras desplazarse, no arrastra el globo afuera.
  const outside = !target || bottom <= 0 || right <= 0 || target.top >= viewport.height || target.left >= viewport.width;
  if (outside) return { side: 'corner', top: clamp(maxTop, maxTop), left: clamp(maxLeft, maxLeft) };
  const alignedLeft = clamp(target.left, maxLeft);
  if (bottom + gap + bubble.height + gap <= viewport.height) return { side: 'below', top: bottom + gap, left: alignedLeft };
  if (target.top - gap - bubble.height >= gap) return { side: 'above', top: target.top - gap - bubble.height, left: alignedLeft };
  const alignedTop = clamp(target.top, maxTop);
  if (right + gap + bubble.width + gap <= viewport.width) return { side: 'right', top: alignedTop, left: right + gap };
  if (target.left - gap - bubble.width >= gap) return { side: 'left', top: alignedTop, left: target.left - gap - bubble.width };
  return { side: 'corner', top: clamp(maxTop, maxTop), left: clamp(maxLeft, maxLeft) };
}
