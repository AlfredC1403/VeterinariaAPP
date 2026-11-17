import { h, uid } from './dom.js';

// Etiqueta + control + mensaje de error junto al campo (RD-22). `control` es un elemento o un componente con `.el`;
// su `trigger` o `input` recibe el foco de la etiqueta y aria-invalid.
export function field({ label, control, hint }) {
  const element = control.el ?? control;
  const target = control.trigger ?? control.input ?? element;
  const id = target.id || uid('field');
  target.id = id;
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  const error = h('p', { class: 'field-error', id: errorId, 'aria-live': 'polite' });
  target.setAttribute('aria-describedby', [target.getAttribute('aria-describedby'), hintId, errorId].filter(Boolean).join(' '));
  const labelEl = h('label', { class: 'field-label', for: id }, label);
  const wrapper = h('div', { class: 'field' }, labelEl, element, hint ? h('p', { class: 'field-hint', id: hintId }, hint) : null, error);
  return {
    el: wrapper,
    // Mensaje que dice cómo corregir el dato; vacío lo quita.
    setError(message) {
      error.textContent = message ?? '';
      if (control.setInvalid) control.setInvalid(Boolean(message));
      else if (message) target.setAttribute('aria-invalid', 'true');
      else target.removeAttribute('aria-invalid');
    },
    setLabel(text) {
      labelEl.textContent = text;
    },
  };
}
