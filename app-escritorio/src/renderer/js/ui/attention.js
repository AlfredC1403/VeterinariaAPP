// El número de productos con alguna alerta vive en el menú, que es de main.js. Las pantallas avisan con este evento,
// sin importar main.js: detail trae el número si ya lo tienen, o null para que el menú lo pida.
const EVENT = 'attention-changed';

export function attentionChanged(count = null) {
  document.dispatchEvent(new CustomEvent(EVENT, { detail: count }));
}

export function onAttentionChanged(listener) {
  document.addEventListener(EVENT, (event) => listener(event.detail));
}
