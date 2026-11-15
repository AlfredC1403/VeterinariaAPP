import { h, ignoreEnter, uid } from './dom.js';
import { rovingIndex } from '../shared/keyboard.js';

// Grupo de opciones propio (RD-20). Tab entra al grupo en la opción elegida y las flechas eligen la siguiente o la
// anterior, como el radio del navegador. options: [{ value, label }].
export function createRadioGroup({ label, options, value = null, onChange } = {}) {
  const labelId = uid('radio-label');
  let current = options.some((o) => o.value === value) ? value : null;
  const buttons = options.map((option) =>
    h(
      'button',
      { type: 'button', class: 'radio', role: 'radio', dataset: { value: String(option.value) } },
      h('span', { class: 'radio-mark', 'aria-hidden': 'true' }),
      h('span', {}, option.label),
    ),
  );
  const group = h(
    'div',
    { class: 'radio-group', role: 'radiogroup', 'aria-labelledby': labelId },
    h('span', { class: 'radio-group-label', id: labelId }, label),
    buttons,
  );

  // Sin opción elegida, la primera recibe el Tab para que se pueda entrar al grupo.
  function render() {
    const selected = options.findIndex((o) => o.value === current);
    buttons.forEach((button, i) => {
      button.setAttribute('aria-checked', String(i === selected));
      button.tabIndex = i === (selected >= 0 ? selected : 0) ? 0 : -1;
    });
  }

  function select(index, { focus = false } = {}) {
    const option = options[index];
    if (focus) buttons[index].focus();
    if (option.value === current) return;
    current = option.value;
    render();
    group.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(current);
  }

  buttons.forEach((button, i) => {
    button.addEventListener('click', () => select(i));
    button.addEventListener('keydown', (event) => {
      ignoreEnter(event);
      const target = rovingIndex(i, buttons.length, event.key);
      if (target === null) return;
      event.preventDefault();
      select(target, { focus: true });
    });
  });
  render();

  return {
    el: group,
    get value() {
      return current;
    },
    set value(next) {
      current = options.some((o) => o.value === next) ? next : null;
      render();
    },
  };
}
