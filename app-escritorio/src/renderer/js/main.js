import { h } from './ui/dom.js';
import { brandMark } from './ui/brand.js';
import { icon } from './ui/icons.js';
import { renderHome } from './views/home.js';
import { renderHelpIndex, renderHelpPage } from './views/help.js';

const NAV = [{ key: 'inicio', href: '#/inicio', icon: 'home', label: 'Inicio' }];
const FOOT_NAV = [{ key: 'ayuda', href: '#/ayuda', icon: 'help', label: 'Ayuda' }];
// help: página de ayuda que abre el botón Ayuda (o F1) desde esa pantalla.
const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', help: 'inicio', render: renderHome },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', help: 'ayuda', render: renderHelpIndex },
  { pattern: /^#\/ayuda\/([a-z-]+)$/, nav: 'ayuda', help: 'ayuda', render: (main, [key]) => renderHelpPage(main, { key, backHref }) },
];

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const app = document.getElementById('app');
let settings = { branchName: null, theme: null };
let main;
let currentRoute;
// Última pantalla fuera de la ayuda, para que Volver regrese a ella.
let backHref = '#/inicio';

// Sin tema elegido, la app sigue el de Windows.
function effectiveTheme() {
  return settings.theme ?? (darkQuery.matches ? 'dark' : 'light');
}

function applyTheme() {
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  app.querySelector('.theme-toggle')?.setAttribute('aria-pressed', String(theme === 'dark'));
}

async function toggleTheme() {
  settings = await window.api.call('settings.setTheme', { theme: effectiveTheme() === 'dark' ? 'light' : 'dark' });
  applyTheme();
}

function openScreenHelp() {
  location.hash = `#/ayuda/${currentRoute?.help ?? 'ayuda'}`;
}

const navLink = (item) => h('a', { href: item.href, dataset: { nav: item.key } }, icon(item.icon), h('span', {}, item.label));

function renderShell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const sidebar = h(
    'div',
    { class: 'sidebar' },
    h('div', { class: 'sidebar-brand' }, h('a', { href: '#/inicio', class: 'brand-link' }, brandMark())),
    h('nav', { class: 'nav', 'aria-label': 'Secciones' }, NAV.map(navLink)),
    h('nav', { class: 'nav nav-foot', 'aria-label': 'Ayuda' }, FOOT_NAV.map(navLink)),
  );
  // Excepción a RD-31: la app no sincroniza con nadie y el respaldo es silencioso, así que no muestra estado de sincronización.
  const topbar = h(
    'header',
    { class: 'topbar' },
    settings.branchName
      ? h(
          'div',
          { class: 'topbar-branch' },
          h('span', { class: 'visually-hidden' }, 'Sucursal:'),
          h('span', { class: 'branch-name' }, settings.branchName),
        )
      : null,
    h(
      'div',
      { class: 'topbar-tools' },
      h('button', { type: 'button', class: 'btn', title: 'Ayuda de esta pantalla (F1)', onclick: openScreenHelp }, icon('help'), 'Ayuda'),
      h(
        'button',
        { type: 'button', class: 'btn theme-toggle', 'aria-pressed': String(effectiveTheme() === 'dark'), onclick: toggleTheme },
        icon('moon'),
        'Modo oscuro',
      ),
    ),
  );
  const skip = h('a', { class: 'skip-link', href: '#main', onclick: (event) => (event.preventDefault(), main.focus()) }, 'Ir al contenido');
  app.replaceChildren(skip, h('div', { class: 'shell' }, sidebar, h('div', { class: 'workspace' }, topbar, main)));
}

function route() {
  const hash = location.hash || '#/inicio';
  const match = ROUTES.find((r) => r.pattern.test(hash));
  if (!match) {
    location.replace('#/inicio');
    return;
  }
  if (match.nav !== 'ayuda') backHref = hash;
  currentRoute = match;
  app.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === match.nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  match.render(main, match.pattern.exec(hash).slice(1));
  window.scrollTo(0, 0);
}

settings = await window.api.call('settings.get');
applyTheme();
darkQuery.addEventListener('change', applyTheme);
renderShell();
window.addEventListener('hashchange', route);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'F1') return;
  event.preventDefault();
  openScreenHelp();
});
route();
