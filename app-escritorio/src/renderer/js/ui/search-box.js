import { h, uid } from './dom.js';
import { ApiError } from '../api.js';
import { reportError } from '../errors.js';

const NO_MATCH = 'Nada coincide. Revisar el nombre o el código.';
const FAILED = 'No se pudo buscar. Escribir de nuevo para reintentar.';
const DELAY_MS = 150;

// Campo de búsqueda con lista de resultados, siempre a la vista para escribir sin abrir nada (RD-20, RD-21).
// Las flechas recorren, Enter elige, Esc borra lo escrito. search(texto) devuelve [{ value, label, detail, meta }].
// noMatch es el aviso cuando nada coincide, para decir qué revisar en esa búsqueda. onEmptyEnter corre con Enter sin
// nada escrito, por ejemplo para confirmar la ventana y que avise qué falta.
export function createSearchBox({
  id = uid('search'),
  placeholder,
  search,
  onPick,
  maxlength = 80,
  noMatch = NO_MATCH,
  onEmptyEnter = null,
}) {
  const listId = `${id}-list`;
  const input = h('input', {
    id,
    class: 'input',
    type: 'text',
    role: 'combobox',
    autocomplete: 'off',
    'aria-expanded': 'false',
    'aria-controls': listId,
    'aria-autocomplete': 'list',
    placeholder,
    maxlength,
  });
  const list = h('ul', { class: 'search-list', id: listId, role: 'listbox', hidden: true });
  // El aviso va fuera de la lista: un listbox solo admite opciones.
  const note = h('p', { class: 'search-empty', 'aria-live': 'polite' });
  let results = [];
  let active = -1;
  let token = 0;
  let timer = null;
  let pending = null;
  let message = '';

  function paint() {
    list.replaceChildren(
      ...results.map((option, index) =>
        h(
          'li',
          {
            id: `${listId}-${index}`,
            class: 'search-option',
            role: 'option',
            'aria-selected': String(index === active),
            // mousedown y no click: el campo no pierde el foco antes de elegir.
            onmousedown: (event) => {
              event.preventDefault();
              pick(index);
            },
          },
          h(
            'span',
            { class: 'search-name' },
            option.label,
            option.detail ? h('span', { class: 'muted small' }, ` ${option.detail}`) : null,
          ),
          option.meta ? h('span', { class: 'search-meta small' }, option.meta) : null,
        ),
      ),
    );
    note.textContent = message;
    note.hidden = !message;
    list.hidden = !results.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (active >= 0) input.setAttribute('aria-activedescendant', `${listId}-${active}`);
    else input.removeAttribute('aria-activedescendant');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function close() {
    clearTimeout(timer);
    timer = null;
    pending = null;
    token += 1;
    results = [];
    active = -1;
    message = '';
    paint();
  }

  function run(text) {
    pending = load(text);
    return pending;
  }

  async function load(text) {
    const mine = (token += 1);
    try {
      const found = await search(text);
      if (mine !== token) return;
      results = found;
      active = found.length ? 0 : -1;
      message = found.length ? '' : noMatch;
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results = [];
      active = -1;
      message = FAILED;
    }
    pending = null;
    paint();
  }

  function pick(index) {
    const option = results[index];
    if (!option) return;
    input.value = '';
    close();
    onPick(option);
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const text = input.value.trim();
    if (!text) {
      close();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      run(text);
    }, DELAY_MS);
  });
  input.addEventListener('blur', () => {
    list.hidden = true;
    note.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  });
  input.addEventListener('focus', () => {
    if (results.length || message) paint();
  });
  input.addEventListener('keydown', (event) => {
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + results.length) % results.length;
      paint();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!input.value.trim() && !pending && onEmptyEnter) {
        onEmptyEnter();
        return;
      }
      // Enter antes de que llegue la búsqueda la corre de una vez, o la espera, y elige el primero.
      if (timer && input.value.trim()) {
        clearTimeout(timer);
        timer = null;
        run(input.value.trim()).then(() => pick(active));
      } else if (pending) pending.then(() => pick(active));
      else pick(active);
    } else if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      close();
    }
  });

  return {
    el: h('div', { class: 'search-box' }, input, list, note),
    input,
    focus: () => input.focus(),
  };
}
