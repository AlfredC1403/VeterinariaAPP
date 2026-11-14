import { clear, h, uid } from './dom.js';
import { normalizeText } from '../shared/text.js';
import { createPopover } from './popover.js';

const FILTER_THRESHOLD = 7;

// Select propio con teclado (RD-20, RD-21).
// options: [{ value, label, detail? }]. search: función async opcional que devuelve opciones;
// si falla con un error que trae searchMessage, la lista muestra ese texto.
export function createSelect({
  id = uid('select'),
  options = [],
  value = null,
  placeholder = 'Seleccionar',
  onChange,
  search,
  ariaLabel,
} = {}) {
  let current = options.find((o) => o.value === value) ?? null;
  let items = options;
  let visible = [];
  let activeIndex = -1;
  let open = false;
  let searchToken = 0;
  const listId = `${id}-list`;

  const valueEl = h('span', { class: 'select-value' });
  const trigger = h(
    'button',
    {
      type: 'button',
      id,
      class: 'select-trigger',
      role: 'combobox',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-controls': listId,
      'aria-label': ariaLabel,
    },
    valueEl,
    h('span', { class: 'select-caret', 'aria-hidden': 'true' }),
  );
  const filter = h('input', {
    class: 'input select-filter',
    type: 'text',
    autocomplete: 'off',
    'aria-label': 'Filtrar opciones',
    'aria-controls': listId,
  });
  const list = h('ul', { class: 'select-list', role: 'listbox', id: listId });
  const popup = h('div', { class: 'select-popup', hidden: true }, filter, list);
  const root = h('div', { class: 'select' }, trigger, popup);
  const popover = createPopover({ root, popup, onOutside: () => closePopup({ focusTrigger: false }) });

  const usesFilter = () => Boolean(search) || items.length >= FILTER_THRESHOLD;

  function renderValue() {
    clear(valueEl);
    if (current) valueEl.append(current.label);
    else valueEl.append(h('span', { class: 'select-placeholder' }, placeholder));
  }

  function setActive(index) {
    activeIndex = index;
    [...list.children].forEach((li, i) => li.classList.toggle('active', i === index));
    const activeEl = list.children[index];
    const focusTarget = usesFilter() ? filter : trigger;
    if (activeEl && activeEl.id) {
      focusTarget.setAttribute('aria-activedescendant', activeEl.id);
      activeEl.scrollIntoView({ block: 'nearest' });
    } else {
      focusTarget.removeAttribute('aria-activedescendant');
    }
  }

  function renderList(message) {
    clear(list);
    if (message) {
      list.append(h('li', { class: 'select-empty', role: 'presentation' }, message));
      setActive(-1);
      return;
    }
    visible.forEach((option, i) => {
      list.append(
        h(
          'li',
          {
            id: `${id}-opt-${i}`,
            class: 'select-option',
            role: 'option',
            'aria-selected': current?.value === option.value ? 'true' : 'false',
            onmousedown: (event) => event.preventDefault(),
            onclick: () => choose(option),
          },
          option.label,
          option.detail ? h('span', { class: 'option-detail' }, option.detail) : null,
        ),
      );
    });
    if (!visible.length) list.append(h('li', { class: 'select-empty', role: 'presentation' }, 'Sin resultados'));
    const selectedIndex = visible.findIndex((o) => o.value === current?.value);
    setActive(visible.length ? Math.max(selectedIndex, 0) : -1);
  }

  async function applyFilter() {
    const query = filter.value.trim();
    if (search) {
      const token = ++searchToken;
      renderList('Buscando...');
      try {
        const found = await search(query);
        if (token !== searchToken) return;
        visible = found;
        renderList(found.length ? null : query ? 'Sin resultados' : 'Escribir para buscar');
        if (open) {
          popover.place();
          popover.reveal();
        }
      } catch (error) {
        if (token === searchToken) renderList(error?.searchMessage ?? 'No se pudo buscar. Revisar la conexión.');
      }
      return;
    }
    const q = normalizeText(query);
    visible = q ? items.filter((o) => normalizeText(o.label).includes(q)) : items;
    renderList();
  }

  function openPopup(initialText = '') {
    if (open) return;
    open = true;
    trigger.setAttribute('aria-expanded', 'true');
    filter.hidden = !usesFilter();
    filter.value = initialText;
    applyFilter();
    popover.show();
    // Con la lista oculta no se pudo llevar la opción elegida a la vista; ahora sí.
    setActive(activeIndex);
    if (usesFilter()) filter.focus();
  }

  function closePopup({ focusTrigger = true } = {}) {
    if (!open) return;
    open = false;
    popover.hide();
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
    if (focusTrigger) trigger.focus();
  }

  function choose(option) {
    const changed = current?.value !== option.value;
    current = option;
    renderValue();
    closePopup();
    if (changed) {
      root.dispatchEvent(new Event('input', { bubbles: true }));
      onChange?.(option.value, option);
    }
  }

  function onListKeys(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(activeIndex + 1, visible.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(activeIndex - 1, 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(visible.length - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (visible[activeIndex]) choose(visible[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePopup();
    } else if (event.key === 'Tab') {
      closePopup({ focusTrigger: false });
    } else {
      return false;
    }
    return true;
  }

  trigger.addEventListener('keydown', (event) => {
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        openPopup();
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && usesFilter()) {
        event.preventDefault();
        openPopup(event.key);
      }
      return;
    }
    if (onListKeys(event)) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (visible[activeIndex]) choose(visible[activeIndex]);
    } else if (event.key.length === 1) {
      const start = normalizeText(event.key);
      const index = visible.findIndex((o) => normalizeText(o.label).startsWith(start));
      if (index >= 0) setActive(index);
    }
  });
  trigger.addEventListener('click', () => (open ? closePopup() : openPopup()));
  filter.addEventListener('keydown', onListKeys);
  filter.addEventListener('input', (event) => {
    event.stopPropagation();
    applyFilter();
  });

  renderValue();

  return {
    el: root,
    trigger,
    get value() {
      return current?.value ?? null;
    },
    get option() {
      return current;
    },
    setValue(newValue, option) {
      current = option ?? items.find((o) => o.value === newValue) ?? null;
      renderValue();
    },
    // El valor elegido se conserva si sigue en las opciones nuevas.
    setOptions(newOptions) {
      items = newOptions;
      current = items.find((o) => o.value === current?.value) ?? null;
      renderValue();
      if (open) applyFilter();
    },
    setInvalid(invalid) {
      if (invalid) trigger.setAttribute('aria-invalid', 'true');
      else trigger.removeAttribute('aria-invalid');
    },
    focus() {
      trigger.focus();
    },
  };
}
