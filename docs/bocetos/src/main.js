// Bocetos navegables de la Fase 0: marco de la app, rutas y cambio de puesto para verlos como cajero o administrador.
import { h } from '../../../inventario-temporal/public/js/ui/dom.js';
import { brandMark } from '../../../inventario-temporal/public/js/ui/brand.js';
import { createDrawer } from '../../../inventario-temporal/public/js/ui/drawer.js';
import { initials } from '../../../inventario-temporal/public/js/shared/text.js';
import { icon } from './icons.js';
import { initialTheme } from './theme.js';
import { settings, users } from './data.js';
import { store } from './store.js';
import { openScreenHelp, renderHelpIndex } from './help.js';
import { renderHome } from './screens/home.js';
import { renderSell, renderSales } from './screens/sell.js';
import { renderInventory, renderItem } from './screens/inventory.js';
import { renderEntry } from './screens/entry.js';
import { renderCustomer, renderCustomers } from './screens/customers.js';
import { renderCash } from './screens/cash.js';
import { renderReports } from './screens/reports.js';
import { renderServices } from './screens/services.js';
import { renderSettings, renderUsers } from './screens/admin.js';

const DRAWER_QUERY = '(max-width: 79.9375rem)';
const ROLE_LABELS = { cajero: 'Cajero', administrador: 'Administrador' };

const NAV = [
  { key: 'inicio', href: '#/inicio', icon: 'home', label: 'Inicio' },
  { key: 'vender', href: '#/vender', icon: 'sell', label: 'Vender' },
  { key: 'inventario', href: '#/inventario', icon: 'inventory', label: 'Inventario' },
  { key: 'entrada', href: '#/entrada', icon: 'entry', label: 'Entrada de mercadería' },
  { key: 'servicios', href: '#/servicios', icon: 'services', label: 'Servicios' },
  { key: 'clientes', href: '#/clientes', icon: 'customers', label: 'Clientes con crédito' },
  { key: 'caja', href: '#/caja', icon: 'cash', label: 'Caja' },
  { key: 'reportes', href: '#/reportes', icon: 'reports', label: 'Reportes' },
  { key: 'usuarios', href: '#/usuarios', icon: 'users', label: 'Usuarios', admin: true },
  { key: 'configuracion', href: '#/configuracion', icon: 'settings', label: 'Configuración', admin: true },
  { key: 'ayuda', href: '#/ayuda', icon: 'help', label: 'Ayuda' },
];

const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', help: 'inicio', render: renderHome },
  { pattern: /^#\/vender$/, nav: 'vender', help: 'vender', render: renderSell },
  { pattern: /^#\/ventas$/, nav: 'vender', help: 'ventas', render: renderSales },
  { pattern: /^#\/inventario$/, nav: 'inventario', help: 'inventario', render: renderInventory },
  { pattern: /^#\/producto\/(\w+)$/, nav: 'inventario', help: 'producto', render: renderItem },
  { pattern: /^#\/entrada$/, nav: 'entrada', help: 'entrada', render: renderEntry },
  { pattern: /^#\/clientes$/, nav: 'clientes', help: 'clientes', render: renderCustomers },
  { pattern: /^#\/cliente\/(\w+)$/, nav: 'clientes', help: 'cliente', render: renderCustomer },
  { pattern: /^#\/caja$/, nav: 'caja', help: 'caja', render: renderCash },
  { pattern: /^#\/reportes$/, nav: 'reportes', help: 'reportes', render: renderReports },
  { pattern: /^#\/servicios$/, nav: 'servicios', help: 'servicios', render: renderServices },
  { pattern: /^#\/usuarios$/, nav: 'usuarios', help: 'usuarios', render: renderUsers },
  { pattern: /^#\/configuracion$/, nav: 'configuracion', help: 'configuracion', render: renderSettings },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', help: 'indice', render: renderHelpIndex },
];

const THEME_KEY = 'bocetos-tema';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

const app = document.getElementById('app');
let main;
let drawer;
let currentRoute;
let cleanup = null;

// El tema elegido se recuerda en este navegador; sin elección, sigue el del sistema. Si el navegador no deja guardar, la
// elección dura hasta cerrar la página.
function savedTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}
let chosenTheme = savedTheme();

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  app.querySelector('.theme-toggle')?.setAttribute('aria-pressed', String(theme === 'dark'));
}

function toggleTheme() {
  chosenTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, chosenTheme);
  } catch {
    // La elección queda en chosenTheme.
  }
  applyTheme(chosenTheme);
}

function themeToggle() {
  return h(
    'button',
    {
      type: 'button',
      class: 'btn theme-toggle',
      'aria-label': 'Modo oscuro',
      'aria-pressed': String(document.documentElement.dataset.theme === 'dark'),
      onclick: toggleTheme,
    },
    icon('moon'),
    h('span', { class: 'btn-label' }, 'Modo oscuro'),
  );
}

function roleSwitch() {
  return h(
    'div',
    { class: 'sketch-bar', role: 'group', 'aria-label': 'Puesto con el que se ven los bocetos' },
    h('p', {}, h('strong', {}, 'Boceto'), ' con datos de ejemplo. Lo que se registre se pierde al cerrar la página.'),
    h(
      'div',
      { class: 'sketch-roles' },
      h('span', { class: 'small' }, 'Ver como'),
      Object.entries(ROLE_LABELS).map(([role, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            'aria-pressed': String(store.role === role),
            onclick: () => {
              if (store.role === role) return;
              store.role = role;
              renderShell();
              route();
            },
          },
          label,
        ),
      ),
    ),
  );
}

function renderShell() {
  const userName = users[store.role];
  main = h('main', { id: 'main', tabindex: '-1' });
  const menuButton = h(
    'button',
    { type: 'button', class: 'icon-button menu-button', 'aria-controls': 'sidebar', 'aria-expanded': 'false' },
    icon('menu'),
    'Menú',
  );
  const closeButton = h(
    'button',
    { type: 'button', class: 'icon-button drawer-close', onclick: () => drawer.hide() },
    icon('close'),
    h('span', { class: 'visually-hidden' }, 'Cerrar menú'),
  );
  const closeDrawer = () => drawer?.hide();
  const sidebar = h(
    'div',
    { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'sidebar-brand' }, closeButton, h('a', { href: '#/inicio', class: 'brand-link', onclick: closeDrawer }, brandMark())),
    h(
      'nav',
      { class: 'nav', 'aria-label': 'Secciones' },
      NAV.filter((item) => !item.admin || store.role === 'administrador').map((item) =>
        h('a', { href: item.href, dataset: { nav: item.key }, onclick: closeDrawer }, icon(item.icon), h('span', {}, item.label)),
      ),
    ),
    h('div', { class: 'sidebar-foot' }, h('p', { class: 'sidebar-user' }, `${userName} · ${ROLE_LABELS[store.role]}`)),
  );
  const overlay = h('div', { class: 'drawer-overlay', hidden: true });
  const workspace = h(
    'div',
    { class: 'workspace' },
    h(
      'header',
      { class: 'topbar' },
      menuButton,
      h(
        'div',
        { class: 'topbar-branch' },
        h('span', { class: 'topbar-label', 'aria-hidden': 'true' }, icon('branch'), 'Sucursal'),
        h('span', { class: 'visually-hidden' }, 'Sucursal:'),
        h('span', { class: 'branch-name' }, settings.branch),
      ),
      h(
        'div',
        { class: 'topbar-tools' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn help-button',
            'aria-label': 'Ayuda',
            onclick: () => openScreenHelp(currentRoute?.help ?? 'indice'),
          },
          icon('help'),
          h('span', { class: 'btn-label' }, 'Ayuda'),
        ),
        themeToggle(),
        h(
          'div',
          { class: 'user-card' },
          h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(userName)),
          h(
            'span',
            { class: 'user-meta' },
            h('span', { class: 'user-name' }, userName),
            h('span', { class: 'user-role' }, ROLE_LABELS[store.role]),
          ),
        ),
      ),
    ),
    roleSwitch(),
    main,
  );
  const skip = h('a', { class: 'skip-link', href: '#main', onclick: (event) => (event.preventDefault(), main.focus()) }, 'Ir al contenido');
  drawer?.destroy?.();
  app.replaceChildren(skip, h('div', { class: 'shell' }, sidebar, overlay, workspace));
  drawer = createDrawer({ panel: sidebar, toggle: menuButton, overlay, background: workspace, query: DRAWER_QUERY });
}

function route() {
  const hash = location.hash || '#/inicio';
  let match = null;
  for (const r of ROUTES) {
    const m = r.pattern.exec(hash);
    if (m) {
      match = { r, params: m.slice(1) };
      break;
    }
  }
  if (!match) {
    location.replace('#/inicio');
    return;
  }
  currentRoute = match.r;
  app
    .querySelectorAll('[data-nav]')
    .forEach((a) => (a.dataset.nav === match.r.nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  cleanup?.();
  cleanup = null;
  const refresh = () => route();
  const result = match.r.render(main, { params: match.params, refresh });
  if (typeof result === 'function') cleanup = result;
  window.scrollTo(0, 0);
}

applyTheme(initialTheme(chosenTheme, darkQuery.matches));
darkQuery.addEventListener('change', (event) => applyTheme(initialTheme(chosenTheme, event.matches)));
renderShell();
window.addEventListener('hashchange', route);
route();
