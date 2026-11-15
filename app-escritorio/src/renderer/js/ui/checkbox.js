import { h, ignoreEnter } from './dom.js';

// Casilla propia (RD-20): botón con role=checkbox, se marca con clic o Espacio.
export function createCheckbox({ label, checked = false, onChange } = {}) {
  let value = checked;
  const button = h(
    'button',
    { type: 'button', class: 'checkbox', role: 'checkbox', 'aria-checked': String(value) },
    h('span', { class: 'checkbox-box', 'aria-hidden': 'true' }),
    h('span', {}, label),
  );
  const set = (next) => {
    value = next;
    button.setAttribute('aria-checked', String(value));
  };
  button.addEventListener('keydown', ignoreEnter);
  button.addEventListener('click', () => {
    set(!value);
    button.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(value);
  });
  return {
    el: button,
    get checked() {
      return value;
    },
    set checked(next) {
      set(Boolean(next));
    },
  };
}
