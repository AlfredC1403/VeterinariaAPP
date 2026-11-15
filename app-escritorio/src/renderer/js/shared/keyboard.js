import { normalizeText } from './text.js';

const NEXT = ['ArrowDown', 'ArrowRight'];
const PREVIOUS = ['ArrowUp', 'ArrowLeft'];

// Índice que recibe el foco en un grupo de radios o un menú. Las flechas dan la vuelta al llegar a un extremo.
// null si la tecla no mueve. `vertical` limita a Flecha arriba y abajo (menú); el grupo de radios usa las cuatro.
export function rovingIndex(current, count, key, { vertical = false } = {}) {
  if (count <= 0) return null;
  const next = vertical ? key === 'ArrowDown' : NEXT.includes(key);
  const previous = vertical ? key === 'ArrowUp' : PREVIOUS.includes(key);
  // current -1 es "ninguno con foco": Flecha abajo va al primero y Flecha arriba al último.
  if (next) return current < 0 ? 0 : (current + 1) % count;
  if (previous) return current < 0 ? count - 1 : (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

// Primer texto que empieza con la letra escrita, buscando después del actual: "v" dos veces pasa de Vacuna a
// Vitamina. -1 si ninguno empieza así.
export function typeaheadIndex(labels, current, char) {
  const start = normalizeText(char);
  if (!start.trim()) return -1;
  for (let step = 1; step <= labels.length; step += 1) {
    const index = (current + step) % labels.length;
    if (normalizeText(labels[index]).startsWith(start)) return index;
  }
  return -1;
}

// Opciones cuyo texto contiene todo lo escrito, sin importar mayúsculas ni tildes.
export function filterOptions(options, query) {
  const q = normalizeText(query).trim();
  if (!q) return options;
  return options.filter((option) => normalizeText(option.label).includes(q));
}

// Tecla que escribe un carácter, no un atajo: abre el select con el filtro ya escrito.
export function isPrintableKey({ key, ctrlKey = false, metaKey = false, altKey = false }) {
  return key.length === 1 && !ctrlKey && !metaKey && !altKey;
}
