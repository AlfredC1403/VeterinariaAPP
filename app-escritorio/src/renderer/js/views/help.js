import { h, uid } from '../ui/dom.js';
import { HELP_GUIDES, HELP_PAGES, helpPage, isGuide } from '../help/pages.js';
import { manualImageSrc } from '../help/images.js';
import { pageRefs, searchHelp } from '../shared/help-search.js';
import { tourOf } from '../help/tours.js';
import { canTakeTour } from '../shared/tour.js';
import { endTour, startTour } from '../ui/tour.js';
import { focusOpenModal, onModalClose, trapTab } from '../ui/modal.js';

function section(title, items, tag = 'ul', heading = 'h2') {
  if (!items?.length) return null;
  return h(
    'section',
    { class: 'help-section' },
    h(heading, {}, title),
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

// Lo que dice una página de ayuda, igual en la pantalla de ayuda y en el panel. En el panel, el título del panel es el h2.
function helpContent(key, page, user, heading = 'h2') {
  const capture = h('img', { class: 'help-capture', src: manualImageSrc(key), alt: page.capture });
  // En el panel, angosto, una captura larga dejaría los pasos muy abajo: va al final.
  const inPanel = heading === 'h3';
  return [
    h('p', {}, page.purpose),
    tourStart(key, user),
    inPanel ? null : capture,
    section(
      'Pantallas que recorre',
      page.screens?.map((screen) => h('a', { href: `#/ayuda/${screen.key}` }, screen.title)),
      'ul',
      heading,
    ),
    section('Pasos', page.steps, 'ol', heading),
    section('Campos obligatorios', page.fields, 'ul', heading),
    section('Mensajes que pueden aparecer', page.messages, 'ul', heading),
    inPanel ? capture : null,
  ].filter(Boolean);
}

const helpTitle = (key, page) => `${isGuide(key) ? 'Guía' : 'Ayuda'}: ${page.title}`;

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
      h('h1', {}, helpTitle(key, page)),
      h('button', { type: 'button', class: 'btn', onclick: () => (location.hash = backHref ?? '#/ayuda') }, 'Volver'),
    ),
    h('article', { class: 'panel help' }, ...helpContent(key, page, user)),
  );
}

let closePanel = null;

// Excepción a RD-17: el usuario lo pidió de esta forma (F1 con una ventana abierta muestra la ayuda en un panel encima).
// La ventana sigue abierta con lo escrito. Las teclas no le llegan mientras el panel está a la vista, y Esc cierra solo el panel.
export function openHelpPanel(key) {
  closeHelpPanel();
  // Sus atajos y su globo quedarían sobre el panel.
  endTour({ quiet: true });
  const previousFocus = document.activeElement;
  const titleId = uid('help-panel-title');
  const title = h('h2', { id: titleId });
  const article = h('article', { class: 'help' });
  const body = h('div', { class: 'help-panel-body' }, article);
  const show = (pageKey) => {
    const shown = helpPage(pageKey) ? pageKey : 'ayuda';
    const page = helpPage(shown);
    title.textContent = helpTitle(shown, page);
    // Sin recorrido guiado: necesita la pantalla libre, y la ventana la tapa.
    article.replaceChildren(...helpContent(shown, page, null, 'h3'));
    body.scrollTop = 0;
  };
  const panel = h(
    'aside',
    { class: 'help-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h(
      'div',
      { class: 'help-panel-head' },
      title,
      h('button', { type: 'button', class: 'btn', onclick: () => closeHelpPanel() }, 'Cerrar ayuda'),
    ),
    body,
  );
  const layer = h('div', { class: 'help-panel-layer' }, panel);
  const focusPanel = () => panel.querySelector('button').focus();
  // Un enlace a otra página la muestra en el panel: cambiar de pantalla dejaría la ventana abierta encima.
  panel.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/ayuda/"]');
    if (!link) return;
    event.preventDefault();
    show(link.getAttribute('href').slice('#/ayuda/'.length));
    focusPanel();
  });
  layer.addEventListener('mousedown', (event) => {
    if (event.target !== layer) return;
    // Sin esto, el clic deja el foco en el body después de devolverlo a la ventana.
    event.preventDefault();
    closeHelpPanel();
  });
  const onKeys = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'F1') {
      event.preventDefault();
      if (event.key === 'Escape') closeHelpPanel();
    } else if (event.key === 'Tab') {
      trapTab(event, panel);
    } else if (!panel.contains(document.activeElement)) {
      // Enter o Espacio activarían un botón de la ventana tapada.
      event.preventDefault();
      focusPanel();
    }
  };
  const onFocusIn = (event) => {
    if (!panel.contains(event.target)) focusPanel();
  };
  document.addEventListener('keydown', onKeys, { capture: true });
  document.addEventListener('focusin', onFocusIn);
  // Si la ventana se cierra sola, por ejemplo al terminar de guardar, el panel se cierra con ella.
  const stopWatching = onModalClose(() => closeHelpPanel());
  closePanel = () => {
    document.removeEventListener('keydown', onKeys, { capture: true });
    document.removeEventListener('focusin', onFocusIn);
    stopWatching();
    layer.remove();
    closePanel = null;
    // Tras terminar el recorrido, el foco que había quedó en el body.
    if (previousFocus && previousFocus !== document.body && document.contains(previousFocus)) previousFocus.focus();
    else focusOpenModal();
  };
  show(key);
  document.body.append(layer);
  focusPanel();
}

export function closeHelpPanel() {
  closePanel?.();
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
