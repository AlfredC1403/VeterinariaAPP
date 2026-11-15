import { h } from '../ui/dom.js';
import { HELP_PAGES, helpPage } from '../help/pages.js';
import { searchHelp } from '../shared/help-search.js';

function section(title, items, tag = 'ul') {
  if (!items?.length) return null;
  return h(
    'section',
    { class: 'help-section' },
    h('h2', {}, title),
    h(
      tag,
      {},
      items.map((item) => h('li', {}, item)),
    ),
  );
}

// Página de ayuda de una pantalla. backHref es la pantalla desde la que se abrió.
export function renderHelpPage(main, { key, backHref }) {
  const page = helpPage(key);
  if (!page) {
    location.replace('#/ayuda');
    return;
  }
  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, `Ayuda: ${page.title}`),
      h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = backHref ?? '#/ayuda') }, 'Volver'),
    ),
    h(
      'article',
      { class: 'panel help' },
      h('p', {}, page.purpose),
      h('p', { class: 'capture-mark' }, `[Captura pendiente: ${page.capture}]`),
      section('Pasos', page.steps, 'ol'),
      section('Campos obligatorios', page.fields),
      section('Mensajes que pueden aparecer', page.messages),
      section('Atajos de teclado', page.shortcuts),
    ),
  );
}

export function renderHelpIndex(main) {
  const list = h('ul', { class: 'help-index', id: 'help-results' });
  const empty = h('p', { class: 'muted', role: 'status' });
  const input = h('input', {
    type: 'text',
    id: 'help-search',
    class: 'input',
    autocomplete: 'off',
    'aria-controls': 'help-results',
  });
  const show = () => {
    const pages = searchHelp(HELP_PAGES, input.value);
    list.replaceChildren(...pages.map((page) => h('li', {}, h('a', { href: `#/ayuda/${page.key}` }, page.title))));
    empty.textContent = pages.length ? '' : 'Ninguna página menciona esa búsqueda. Probar con otra palabra.';
  };
  input.addEventListener('input', show);
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Ayuda')),
    h(
      'section',
      { class: 'panel help' },
      h('p', {}, 'Manual de la aplicación: una página por pantalla. Funciona sin internet.'),
      h('div', { class: 'field' }, h('label', { for: 'help-search' }, 'Buscar en la ayuda'), input),
      list,
      empty,
    ),
  );
  show();
}
