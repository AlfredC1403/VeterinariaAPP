import { h, uid } from './dom.js';
import { createPopover } from './popover.js';
import { filterOptions, isPrintableKey, typeaheadIndex } from '../shared/keyboard.js';
import { reportError } from '../errors.js';

// Desde esta cantidad de opciones la lista trae un campo para filtrar; con menos, escribir salta a la opción.
const FILTER_THRESHOLD = 7;
const NO_MATCH = 'Ninguna opción coincide. Probar con otra palabra.';

// Select propio con teclado (RD-20, RD-21). options: [{ value, label, detail? }]. Con `search` (async, recibe lo
// escrito y devuelve opciones) es un combobox que busca, por ejemplo productos en la base.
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
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'true',
    'aria-label': search ? 'Escribir para buscar' : 'Filtrar opciones',
    'aria-controls': listId,
  });
  const list = h('ul', { class: 'select-list', role: 'listbox', id: listId });
  const popup = h('div', { class: 'select-popup', hidden: true }, filter, list);
  const root = h('div', { class: 'select' }, trigger, popup);
  const popover = createPopover({ root, popup, onOutside: () => closePopup({ focusTrigger: false }) });

  const usesFilter = () => Boolean(search) || items.length >= FILTER_THRESHOLD;

  function renderValue() {
    valueEl.replaceChildren(current ? current.label : h('span', { class: 'select-placeholder' }, placeholder));
  }

  function setActive(index) {
    activeIndex = index;
    [...list.children].forEach((li, i) => li.classList.toggle('active', i === index));
    const activeEl = list.children[index];
    const focusTarget = usesFilter() ? filter : trigger;
    if (activeEl?.id) {
      focusTarget.setAttribute('aria-activedescendant', activeEl.id);
      activeEl.scrollIntoView({ block: 'nearest' });
    } else {
      focusTarget.removeAttribute('aria-activedescendant');
    }
  }

  function renderList(message) {
    if (message) {
      list.replaceChildren(h('li', { class: 'select-empty', role: 'presentation' }, message));
      setActive(-1);
      return;
    }
    list.replaceChildren(
      ...visible.map((option, i) =>
        h(
          'li',
          {
            id: `${id}-opt-${i}`,
            class: 'select-option',
            role: 'option',
            'aria-selected': current?.value === option.value ? 'true' : 'false',
            // Sin esto el clic quita el foco del filtro antes de elegir y el desplegable se cierra.
            onmousedown: (event) => event.preventDefault(),
            onclick: () => choose(option),
          },
          option.label,
          option.detail ? h('span', { class: 'option-detail' }, option.detail) : null,
        ),
      ),
    );
    if (!visible.length) list.append(h('li', { class: 'select-empty', role: 'presentation' }, NO_MATCH));
    const selectedIndex = visible.findIndex((o) => o.value === current?.value);
    setActive(visible.length ? Math.max(selectedIndex, 0) : -1);
  }

  async function applyFilter() {
    const query = filter.value.trim();
    if (!search) {
      visible = filterOptions(items, query);
      renderList(items.length ? null : 'No hay opciones para elegir.');
      return;
    }
    // Solo cuenta la respuesta de lo último escrito: una búsqueda lenta anterior no pisa la nueva.
    const token = ++searchToken;
    renderList('Buscando...');
    try {
      const found = await search(query);
      if (token !== searchToken) return;
      visible = found;
      renderList(found.length ? null : query ? NO_MATCH : 'Escribir para buscar.');
      if (open) popover.place();
    } catch (error) {
      if (token !== searchToken) return;
      reportError(error);
      renderList('No se pudo buscar. Escribir de nuevo para reintentar.');
    }
  }

  function jumpTo(char) {
    const index = typeaheadIndex(
      visible.map((o) => o.label),
      activeIndex,
      char,
    );
    if (index >= 0) setActive(index);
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
    searchToken += 1;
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
      // El modal escucha input para saber que hay cambios sin guardar.
      root.dispatchEvent(new Event('input', { bubbles: true }));
      onChange?.(option.value, option);
    }
  }

  function onListKeys(event) {
    if (event.key === 'ArrowDown') setActive(Math.min(activeIndex + 1, visible.length - 1));
    else if (event.key === 'ArrowUp') setActive(Math.max(activeIndex - 1, 0));
    else if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(visible.length - 1);
    else if (event.key === 'Enter') {
      if (visible[activeIndex]) choose(visible[activeIndex]);
    } else if (event.key === 'Escape') {
      // Que el Esc no llegue al modal: cierra la lista, no el formulario.
      event.stopPropagation();
      closePopup();
    } else if (event.key === 'Tab') {
      closePopup({ focusTrigger: false });
      return true;
    } else {
      return false;
    }
    event.preventDefault();
    return true;
  }

  trigger.addEventListener('keydown', (event) => {
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        openPopup();
      } else if (isPrintableKey(event)) {
        // Con filtro, la letra queda escrita en él; sin filtro, la lista abre en la opción que empieza con ella.
        event.preventDefault();
        if (usesFilter()) openPopup(event.key);
        else {
          openPopup();
          jumpTo(event.key);
        }
      }
      return;
    }
    if (onListKeys(event)) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (visible[activeIndex]) choose(visible[activeIndex]);
    } else if (isPrintableKey(event)) {
      jumpTo(event.key);
    }
  });
  trigger.addEventListener('click', () => (open ? closePopup() : openPopup()));
  filter.addEventListener('keydown', onListKeys);
  filter.addEventListener('input', (event) => {
    // Escribir en el filtro no es un cambio del formulario.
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
