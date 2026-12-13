import { h } from '../ui/dom.js';
import { HELP_GUIDES, HELP_PAGES, helpPage, isGuide } from '../help/pages.js';
import { pageRefs, searchHelp } from '../shared/help-search.js';
import { tourOf } from '../help/tours.js';
import { canTakeTour } from '../shared/tour.js';
import { startTour } from '../ui/tour.js';

function section(title, items, tag = 'ul') {
  if (!items?.length) return null;
  return h(
    'section',
    { class: 'help-section' },
    h('h2', {}, title),
    h(
      tag,
      {},
      items.map((item) => h('li', {}, typeof item === 'string' ? withLinks(item) : item)),
    ),
  );
}

// "Ver la página ..." dentro de un paso lleva a esa página.
const withLinks = (text) =>
  pageRefs(text, HELP_PAGES).map((part) => (part.key ? h('a', { href: `#/ayuda/${part.key}` }, part.title) : part.text));

// En una guía, el botón que empieza su recorrido. Solo para quien puede hacer la tarea.
function tourStart(key, user) {
  const tour = tourOf(key);
  if (!tour || !user || !canTakeTour(user, tour)) return null;
  return h(
    'div',
    { class: 'help-tour' },
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => startTour(key) }, 'Empezar el recorrido guiado'),
    h(
      'p',
      { class: 'muted' },
      withLinks('Señala en la pantalla dónde tocar en cada paso, mientras se hace la tarea. Ver la página Recorridos guiados.'),
    ),
  );
}

// Página de ayuda de una pantalla. backHref es la pantalla desde la que se abrió.
export function renderHelpPage(main, { key, backHref, user = null }) {
  const page = helpPage(key);
  if (!page) {
    location.replace('#/ayuda');
    return;
  }
  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, `${isGuide(key) ? 'Guía' : 'Ayuda'}: ${page.title}`),
      h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = backHref ?? '#/ayuda') }, 'Volver'),
    ),
    h(
      'article',
      { class: 'panel help' },
      h('p', {}, page.purpose),
      tourStart(key, user),
      h('p', { class: 'capture-mark' }, `[Captura pendiente: ${page.capture}]`),
      section(
        'Pantallas que recorre',
        page.screens?.map((screen) => h('a', { href: `#/ayuda/${screen.key}` }, screen.title)),
      ),
      section('Pasos', page.steps, 'ol'),
      section('Campos obligatorios', page.fields),
      section('Mensajes que pueden aparecer', page.messages),
    ),
  );
}

function linkItems(pages) {
  return pages.map((page) => h('li', {}, h('a', { href: `#/ayuda/${page.key}` }, page.title)));
}

export function renderHelpIndex(main) {
  const list = h('ul', { class: 'help-index', id: 'help-results' });
  const pagesSection = h('section', { class: 'help-section' }, h('h2', {}, 'Páginas de las pantallas'), list);
  const guideList = h('ul', { class: 'help-index', id: 'help-guides' });
  const guides = h('section', { class: 'help-section' }, h('h2', {}, 'Guías de las tareas diarias'), guideList);
  const empty = h('p', { class: 'muted', role: 'status' });
  const input = h('input', {
    type: 'text',
    id: 'help-search',
    class: 'input',
    autocomplete: 'off',
    'aria-controls': 'help-results help-guides',
  });
  const show = () => {
    const pages = searchHelp(HELP_PAGES, input.value);
    const guidePages = searchHelp(HELP_GUIDES, input.value);
    list.replaceChildren(...linkItems(pages));
    guideList.replaceChildren(...linkItems(guidePages));
    pagesSection.hidden = !pages.length;
    guides.hidden = !guidePages.length;
    empty.textContent = pages.length || guidePages.length ? '' : 'Ninguna página ni guía menciona esa búsqueda. Probar con otra palabra.';
  };
  input.addEventListener('input', show);
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Ayuda')),
    h(
      'section',
      { class: 'panel help' },
      h(
        'p',
        {},
        'Manual de la aplicación: una página por pantalla y una guía por cada tarea diaria, con su recorrido guiado. Funciona sin internet.',
      ),
      h('div', { class: 'field' }, h('label', { for: 'help-search' }, 'Buscar en la ayuda'), input),
      pagesSection,
      guides,
      empty,
    ),
  );
  show();
}
