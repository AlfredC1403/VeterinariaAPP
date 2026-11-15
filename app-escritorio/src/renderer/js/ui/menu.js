import { h, uid } from './dom.js';
import { createPopover } from './popover.js';
import { isPrintableKey, rovingIndex, typeaheadIndex } from '../shared/keyboard.js';

// Botón con menú de acciones (RD-20, RD-21). Enter, Espacio o Flecha abajo lo abren en la primera acción y Flecha
// arriba en la última; las flechas recorren, una letra salta a la acción que empieza con ella y Esc cierra.
// items: [{ label, onSelect, danger? }]. Una acción danger va en rojo; la confirmación la pide onSelect.
export function createMenu({ label, items, className = 'btn' }) {
  const id = uid('menu');
  const trigger = h(
    'button',
    { type: 'button', class: `${className} menu-trigger`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': id },
    label,
    h('span', { class: 'select-caret', 'aria-hidden': 'true' }),
  );
  const entries = items.map((item) =>
    h(
      'li',
      { role: 'none' },
      h(
        'button',
        { type: 'button', role: 'menuitem', tabindex: '-1', class: `menu-item${item.danger ? ' menu-item-danger' : ''}` },
        item.label,
      ),
    ),
  );
  const buttons = entries.map((li) => li.firstChild);
  const list = h('ul', { class: 'menu-list', role: 'menu', id, 'aria-label': label }, entries);
  const popup = h('div', { class: 'menu-popup', hidden: true }, list);
  const root = h('div', { class: 'menu' }, trigger, popup);
  const popover = createPopover({ root, popup, onOutside: () => close({ focusTrigger: false }) });
  let open = false;

  function openMenu(index) {
    if (!open) {
      open = true;
      trigger.setAttribute('aria-expanded', 'true');
      popover.show();
    }
    buttons[index]?.focus();
  }

  function close({ focusTrigger = true } = {}) {
    if (!open) return;
    open = false;
    popover.hide();
    trigger.setAttribute('aria-expanded', 'false');
    if (focusTrigger) trigger.focus();
  }

  // Con Enter o Espacio el clic llega con detail 0 y el foco va a la primera acción; con el mouse queda en la lista.
  trigger.addEventListener('click', (event) => {
    if (open) close();
    else if (event.detail === 0) openMenu(0);
    else {
      openMenu(-1);
      list.focus();
    }
  });
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(event.key === 'ArrowDown' ? 0 : buttons.length - 1);
    }
  });
  list.tabIndex = -1;
  list.addEventListener('keydown', (event) => {
    const current = buttons.indexOf(document.activeElement);
    const target = rovingIndex(current, buttons.length, event.key, { vertical: true });
    if (target !== null) {
      event.preventDefault();
      buttons[target].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      close({ focusTrigger: false });
    } else if (isPrintableKey(event)) {
      const index = typeaheadIndex(
        items.map((item) => item.label),
        current,
        event.key,
      );
      if (index >= 0) buttons[index].focus();
    }
  });
  buttons.forEach((button, i) =>
    button.addEventListener('click', () => {
      close();
      items[i].onSelect();
    }),
  );

  return { el: root, trigger, close };
}
