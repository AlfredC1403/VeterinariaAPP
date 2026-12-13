import { h, ignoreEnter } from './dom.js';

// Interruptor propio (RD-20) para lo que se activa o desactiva al momento, sin botón Guardar. Dice Sí o No además
// de mover la perilla, para no depender del color.
export function createSwitch({ label, checked = false, onChange } = {}) {
  let value = checked;
  const state = h('span', { class: 'switch-state', 'aria-hidden': 'true' });
  const button = h(
    'button',
    { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(value) },
    h('span', { class: 'switch-label' }, label),
    h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-thumb' })),
    state,
  );
  const set = (next) => {
    value = next;
    button.setAttribute('aria-checked', String(value));
    state.textContent = value ? 'Sí' : 'No';
  };
  set(value);
  button.addEventListener('keydown', ignoreEnter);
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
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
    // Mientras se guarda no cambia (RD-30). aria-disabled y no disabled: así el foco no se pierde.
    set disabled(next) {
      if (next) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    },
  };
}
