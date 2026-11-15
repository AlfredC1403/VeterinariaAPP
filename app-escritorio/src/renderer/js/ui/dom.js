// h('button', { class: 'btn', onclick }, 'Guardar'): crea elementos sin innerHTML,
// así ningún texto del usuario se interpreta como HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

// Casillas, interruptores y radios propios son botones: sin esto Enter también los marcaría, y el control del
// navegador solo responde a Espacio.
export function ignoreEnter(event) {
  if (event.key === 'Enter') event.preventDefault();
}

let idCounter = 0;
// Id único para unir etiquetas, mensajes y listas con su control (for, aria-controls, aria-describedby).
export function uid(prefix = 'id') {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}
