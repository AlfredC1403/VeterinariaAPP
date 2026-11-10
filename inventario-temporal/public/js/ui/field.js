import { h, uid } from './dom.js';

// Etiqueta + control + mensaje de error junto al campo (RD-22).
// `control` es un elemento o un componente con `.el`; su `trigger` o `input` recibe el foco y aria-invalid.
export function field({ label, control, hint, span2 = false, className = '' }) {
  const element = control.el ?? control;
  const target = control.trigger ?? control.input ?? element;
  const id = target.id || uid('field');
  target.id = id;
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  const error = h('p', { class: 'field-error', id: errorId, 'aria-live': 'polite' });
  target.setAttribute('aria-describedby', [hintId, errorId].filter(Boolean).join(' '));
  const wrapper = h(
    'div',
    { class: `field${span2 ? ' span-2' : ''}${className ? ` ${className}` : ''}` },
    h('label', { class: 'field-label', for: id }, label),
    element,
    hint ? h('p', { class: 'field-hint', id: hintId }, hint) : null,
    error,
  );
  return {
    el: wrapper,
    setError(message) {
      error.textContent = message ?? '';
      if (control.setInvalid) control.setInvalid(Boolean(message));
      else if (message) target.setAttribute('aria-invalid', 'true');
      else target.removeAttribute('aria-invalid');
    },
  };
}

export function textInput({ value = '', type = 'text', maxlength, placeholder, autocomplete = 'off', inputmode } = {}) {
  return h('input', { class: 'input', type, value: value ?? '', maxlength, placeholder, autocomplete, inputmode });
}

export function textArea({ value = '', maxlength } = {}) {
  const el = h('textarea', { class: 'input', maxlength, rows: 3 });
  el.value = value ?? '';
  return el;
}

// Aplica los errores por campo que devuelve el servidor y enfoca el primero.
export function applyFieldErrors(fields, errors = {}) {
  let first = null;
  for (const [key, f] of Object.entries(fields)) {
    f.setError(errors[key] ?? '');
    if (errors[key] && !first) first = f;
  }
  first?.el.querySelector('input, textarea, button')?.focus();
  return Boolean(first);
}

// Muestra el error del servidor: por campo si los trae, si no arriba del formulario. Un error de un
// campo que el formulario no tiene (por ejemplo, el producto ya elegido) también va arriba, con su texto.
// Devuelve false para que el modal quede abierto.
export function showServerError(modal, fields, error) {
  const shown = error.fields ? applyFieldErrors(fields, error.fields) : false;
  const elsewhere = Object.entries(error.fields ?? {})
    .filter(([key, message]) => message && !fields[key])
    .map(([, message]) => message);
  if (elsewhere.length) modal.setFormError(elsewhere.join(' '));
  else if (!shown) modal.setFormError(error.message);
  return false;
}
