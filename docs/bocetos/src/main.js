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
import { renderHome, attentionCount } from './screens/home.js';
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

// El menú va en grupos; Ayuda queda abajo, junto al usuario.
const NAV = [
  { key: 'inicio', group: 'General', href: '#/inicio', icon: 'home', label: 'Inicio' },
  { key: 'vender', group: 'General', href: '#/vender', icon: 'sell', label: 'Vender' },
  { key: 'inventario', group: 'Inventario', href: '#/inventario', icon: 'inventory', label: 'Inventario', badge: true },
  { key: 'entrada', group: 'Inventario', href: '#/entrada', icon: 'entry', label: 'Entrada de mercadería' },
  { key: 'servicios', group: 'Inventario', href: '#/servicios', icon: 'services', label: 'Servicios' },
  { key: 'caja', group: 'Finanzas', href: '#/caja', icon: 'cash', label: 'Caja' },
  { key: 'clientes', group: 'Finanzas', href: '#/clientes', icon: 'customers', label: 'Clientes con crédito' },
  { key: 'reportes', group: 'Finanzas', href: '#/reportes', icon: 'reports', label: 'Reportes' },
  { key: 'usuarios', group: 'Administración', href: '#/usuarios', icon: 'users', label: 'Usuarios', admin: true },
  { key: 'configuracion', group: 'Administración', href: '#/configuracion', icon: 'settings', label: 'Configuración', admin: true },
  { key: 'ayuda', foot: true, href: '#/ayuda', icon: 'help', label: 'Ayuda' },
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
const SIDE_KEY = 'bocetos-menu';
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
      title: 'Modo oscuro',
      'aria-pressed': String(document.documentElement.dataset.theme === 'dark'),
      onclick: toggleTheme,
    },
    icon('moon'),
    h('span', { class: 'btn-label' }, 'Modo oscuro'),
  );
}

// El menú contraído (solo íconos) también se recuerda en este navegador.
function savedSide() {
  try {
    return localStorage.getItem(SIDE_KEY) === 'mini' ? 'mini' : 'full';
  } catch {
    return 'full';
  }
}
let sideMode = savedSide();

// Íconos de trazo para el marco; el resto de los íconos de la app son los de siempre.
const SVG_NS = 'http://www.w3.org/2000/svg';
const LINE_ICONS = {
  bell: [
    ['path', { d: 'M6 17v-6a6 6 0 0 1 12 0v6l1.6 2.2H4.4z' }],
    ['path', { d: 'M10 21.5h4' }],
  ],
  panel: [
    ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 3 }],
    ['path', { d: 'M9.5 4.5v15' }],
  ],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
};
function lineIcon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon icon-line');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const [tag, attrs] of LINE_ICONS[name]) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    svg.append(el);
  }
  return svg;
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

// Productos que piden atención: el número va en el menú y en la campana, y se pone al día en cada pantalla.
function updateAttention() {
  const n = attentionCount();
  const badge = app.querySelector('.nav-badge');
  if (badge) {
    badge.replaceChildren(
      ...(n
        ? [String(n), h('span', { class: 'visually-hidden' }, n === 1 ? ' producto requiere atención' : ' productos requieren atención')]
        : []),
    );
  }
  const bell = app.querySelector('.bell');
  if (bell) {
    bell.setAttribute(
      'aria-label',
      n ? `Alertas: ${n} ${n === 1 ? 'producto requiere' : 'productos requieren'} atención` : 'Alertas: ningún producto requiere atención',
    );
    bell.querySelector('.bell-dot')?.toggleAttribute('hidden', !n);
  }
}

function renderShell() {
  const userName = users[store.role];
  main = h('main', { id: 'main', tabindex: '-1' });
  const menuButton = h(
    'button',
    { type: 'button', class: 'icon-button menu-button', 'aria-controls': 'sidebar', 'aria-expanded': 'false', 'aria-label': 'Menú' },
    icon('menu'),
    h('span', { class: 'menu-text' }, 'Menú'),
  );
  const closeButton = h(
    'button',
    { type: 'button', class: 'icon-button drawer-close', onclick: () => drawer.hide() },
    icon('close'),
    h('span', { class: 'visually-hidden' }, 'Cerrar menú'),
  );
  const closeDrawer = () => drawer?.hide();

  const navLink = (item) =>
    h(
      'a',
      { href: item.href, title: item.label, dataset: { nav: item.key }, onclick: closeDrawer },
      icon(item.icon),
      h('span', { class: 'nav-label' }, item.label),
      item.badge ? h('span', { class: 'nav-badge' }) : null,
    );
  const groups = [];
  for (const item of NAV.filter((i) => !i.foot && (!i.admin || store.role === 'administrador'))) {
    let group = groups.find((g) => g.name === item.group);
    if (!group) groups.push((group = { name: item.group, items: [] }));
    group.items.push(item);
  }

  const sidebar = h(
    'div',
    { class: 'sidebar', id: 'sidebar' },
    h(
      'div',
      { class: 'sidebar-brand' },
      closeButton,
      h(
        'a',
        { href: '#/inicio', class: 'brand-link', onclick: closeDrawer },
        brandMark(),
        // Nombre junto al logo: cada diseño decide si se ve (--brand-text-display). El alt del logo ya dice el nombre.
        h(
          'span',
          { class: 'brand-text' },
          h('span', { class: 'brand-title', 'aria-hidden': 'true' }, 'Veterinaria Castro'),
          h('span', { class: 'brand-sub' }, 'Clínica & Farmacia'),
        ),
      ),
    ),
    h(
      'nav',
      { class: 'nav', 'aria-label': 'Secciones' },
      groups.flatMap((g) => [h('p', { class: 'nav-group' }, h('span', { class: 'nav-group-text' }, g.name)), ...g.items.map(navLink)]),
    ),
    h(
      'div',
      { class: 'sidebar-foot' },
      h('nav', { class: 'nav', 'aria-label': 'Ayuda' }, NAV.filter((i) => i.foot).map(navLink)),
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
  );
  const overlay = h('div', { class: 'drawer-overlay', hidden: true });

  const shell = h('div', { class: 'shell', dataset: { side: sideMode } });
  const collapseButton = h(
    'button',
    { type: 'button', class: 'icon-button collapse-button', 'aria-controls': 'sidebar' },
    lineIcon('panel'),
  );
  const syncCollapse = () => {
    const expanded = sideMode !== 'mini';
    collapseButton.setAttribute('aria-expanded', String(expanded));
    collapseButton.setAttribute('aria-label', expanded ? 'Contraer el menú' : 'Expandir el menú');
    collapseButton.setAttribute('title', expanded ? 'Contraer el menú' : 'Expandir el menú');
    shell.dataset.side = sideMode;
  };
  collapseButton.addEventListener('click', () => {
    sideMode = sideMode === 'mini' ? 'full' : 'mini';
    try {
      localStorage.setItem(SIDE_KEY, sideMode);
    } catch {
      // La elección queda en sideMode.
    }
    syncCollapse();
  });
  syncCollapse();

  const workspace = h(
    'div',
    { class: 'workspace' },
    h(
      'header',
      { class: 'topbar' },
      menuButton,
      collapseButton,
      h(
        'div',
        { class: 'topbar-branch' },
        h('span', { class: 'topbar-label', 'aria-hidden': 'true' }, icon('branch')),
        h('span', { class: 'visually-hidden' }, 'Sucursal:'),
        h('span', { class: 'branch-name' }, settings.branch),
      ),
      h(
        'div',
        { class: 'topbar-tools' },
        h(
          'a',
          { class: 'icon-button bell', href: '#/inventario', 'aria-label': 'Alertas', title: 'Alertas de inventario' },
          lineIcon('bell'),
          h('span', { class: 'bell-dot', 'aria-hidden': 'true' }),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn help-button',
            'aria-label': 'Ayuda',
            title: 'Ayuda de esta pantalla',
            onclick: () => openScreenHelp(currentRoute?.help ?? 'indice'),
          },
          icon('help'),
          h('span', { class: 'btn-label' }, 'Ayuda'),
        ),
        themeToggle(),
        h(
          'a',
          { class: 'btn btn-primary new-sale', href: '#/vender', 'aria-label': 'Nueva venta' },
          lineIcon('plus'),
          h('span', { class: 'new-sale-text' }, 'Nueva venta'),
        ),
      ),
    ),
    roleSwitch(),
    main,
  );
  const skip = h('a', { class: 'skip-link', href: '#main', onclick: (event) => (event.preventDefault(), main.focus()) }, 'Ir al contenido');
  drawer?.destroy?.();
  shell.append(sidebar, overlay, workspace);
  app.replaceChildren(skip, shell);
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
  updateAttention();
  window.scrollTo(0, 0);
}

applyTheme(initialTheme(chosenTheme, darkQuery.matches));
darkQuery.addEventListener('change', (event) => applyTheme(initialTheme(chosenTheme, event.matches)));
renderShell();
window.addEventListener('hashchange', route);
route();
