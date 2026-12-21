import { h } from './ui/dom.js';
import { brandMark } from './ui/brand.js';
import { icon } from './ui/icons.js';
import { withTooltip } from './ui/tooltip.js';
import { createMenu } from './ui/menu.js';
import { closeOpenModal, isModalOpen } from './ui/modal.js';
import { endTour } from './ui/tour.js';
import { openFormModal } from './ui/form.js';
import { toast } from './ui/toast.js';
import { onAttentionChanged } from './ui/attention.js';
import { watchStickyColumns } from './ui/table-scroll.js';
import { renderHome } from './views/home.js';
import { closeHelpPanel, openHelpPanel, renderHelpIndex, renderHelpPage } from './views/help.js';
import { isGuide } from './help/pages.js';
import { renderScreenError } from './views/screen-error.js';
import { changePasswordFields, renderLogin, renderRequiredPasswordChange } from './views/auth.js';
import { renderSetup } from './views/setup.js';
import { renderUsers } from './views/users.js';
import { renderAudit } from './views/audit.js';
import { renderSettings } from './views/settings.js';
import { renderPrinter } from './views/printer.js';
import { renderCloud } from './views/cloud.js';
import { renderCatalogs } from './views/catalogs.js';
import { renderProduct, renderProducts } from './views/products.js';
import { renderServices } from './views/services.js';
import { renderInventory } from './views/inventory.js';
import { renderEntry } from './views/entry.js';
import { clearSaleDraft, renderSell } from './views/sell.js';
import { renderSaleDetail, renderSales } from './views/sales.js';
import { renderCustomer, renderCustomers } from './views/customers.js';
import { closeStaleCash, renderCash, renderCashDetail } from './views/cash.js';
import { renderReport, renderReports } from './views/reports.js';
import { reportHelpKey, reportOf } from './shared/reports.js';
import { ApiError, call, handleSessionClosed } from './api.js';
import { attentionLabel } from './shared/inventory.js';
import { can } from './shared/permissions.js';
import { listMemory } from './shared/pagination.js';
import { groupNav } from './shared/nav.js';
import { SESSION_EXPIRED } from './shared/messages.js';
import { installErrorHandlers, reportError, showError } from './errors.js';

// permission: la entrada del menú y la pantalla solo existen para quien la tiene (la capa de datos lo vuelve a revisar).
// group: sección del menú bajo la que va la entrada.
const NAV = [
  { key: 'inicio', group: 'General', href: '#/inicio', icon: 'home', label: 'Inicio' },
  { key: 'vender', group: 'General', href: '#/vender', icon: 'cart', label: 'Vender', permission: 'sales.create' },
  { key: 'caja', group: 'General', href: '#/caja', icon: 'cash', label: 'Caja', permission: 'business.view' },
  { key: 'ventas', group: 'General', href: '#/ventas', icon: 'receipt', label: 'Ventas registradas', permission: 'business.view' },
  { key: 'clientes', group: 'General', href: '#/clientes', icon: 'customer', label: 'Clientes con crédito', permission: 'business.view' },
  { key: 'reportes', group: 'General', href: '#/reportes', icon: 'report', label: 'Reportes', permission: 'reports.view' },
  {
    key: 'inventario',
    group: 'Inventario',
    href: '#/inventario',
    icon: 'inventory',
    label: 'Inventario',
    permission: 'business.view',
    badge: true,
  },
  {
    key: 'entrada',
    group: 'Inventario',
    href: '#/entrada',
    icon: 'entry',
    label: 'Entrada de mercadería',
    permission: 'inventory.entry',
  },
  { key: 'productos', group: 'Catálogo', href: '#/productos', icon: 'box', label: 'Productos', permission: 'business.view' },
  { key: 'servicios', group: 'Catálogo', href: '#/servicios', icon: 'service', label: 'Servicios', permission: 'business.view' },
  {
    key: 'catalogos',
    group: 'Catálogo',
    href: '#/categorias-y-unidades',
    icon: 'tag',
    label: 'Categorías y unidades',
    permission: 'business.view',
  },
  { key: 'usuarios', group: 'Administración', href: '#/usuarios', icon: 'users', label: 'Usuarios', permission: 'users.view' },
  { key: 'auditoria', group: 'Administración', href: '#/auditoria', icon: 'audit', label: 'Auditoría', permission: 'audit.view' },
  { key: 'impresora', group: 'Administración', href: '#/impresora', icon: 'printer', label: 'Impresora', permission: 'printer.manage' },
  // Solo el superadmin: el respaldo externo no aparece para nadie más (plan, sección 5).
  {
    key: 'respaldo',
    group: 'Administración',
    href: '#/respaldo-externo',
    icon: 'settings',
    label: 'Respaldo externo',
    permission: 'tools.technical',
  },
  {
    key: 'configuracion',
    group: 'Administración',
    href: '#/configuracion',
    icon: 'settings',
    label: 'Configuración',
    permission: 'settings.manage',
  },
];
const FOOT_NAV = [{ key: 'ayuda', href: '#/ayuda', icon: 'help', label: 'Ayuda' }];
// help: página de ayuda que abre el botón Ayuda (o F1) desde esa pantalla, o una función que la elige con lo que
// capturó el patrón.
const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', help: 'inicio', render: renderHome },
  { pattern: /^#\/vender$/, nav: 'vender', help: 'vender', permission: 'sales.create', render: renderSell },
  { pattern: /^#\/caja$/, nav: 'caja', help: 'caja', permission: 'business.view', render: (main) => renderCash(main, { user }) },
  {
    pattern: /^#\/caja\/([0-9a-f-]{36})$/,
    nav: 'caja',
    help: 'caja',
    permission: 'business.view',
    render: (main, [id]) => renderCashDetail(main, { user, id }),
  },
  {
    pattern: /^#\/ventas$/,
    nav: 'ventas',
    help: 'ventas-del-dia',
    permission: 'business.view',
    render: (main) => renderSales(main, { user }),
  },
  {
    pattern: /^#\/ventas\/([0-9a-f-]{36})$/,
    nav: 'ventas',
    help: 'ventas-del-dia',
    permission: 'business.view',
    render: (main, [id]) => renderSaleDetail(main, { user, id }),
  },
  {
    pattern: /^#\/clientes$/,
    nav: 'clientes',
    help: 'clientes-con-credito',
    permission: 'business.view',
    render: (main) => renderCustomers(main, { user }),
  },
  {
    pattern: /^#\/clientes\/(\d+)$/,
    nav: 'clientes',
    help: 'recibir-un-abono',
    permission: 'business.view',
    render: (main, [id]) => renderCustomer(main, { user, id: Number(id) }),
  },
  { pattern: /^#\/reportes$/, nav: 'reportes', help: 'reportes', permission: 'reports.view', render: renderReports },
  {
    pattern: /^#\/reportes\/([a-z-]+)$/,
    nav: 'reportes',
    help: ([key]) => (reportOf(key) ? reportHelpKey(key) : 'reportes'),
    permission: 'reports.view',
    render: (main, [key]) => renderReport(main, { key }),
  },
  {
    pattern: /^#\/usuarios$/,
    nav: 'usuarios',
    help: 'usuarios',
    permission: 'users.view',
    render: (main) => renderUsers(main, { user, onOwnDataChanged: refreshSession }),
  },
  {
    pattern: /^#\/productos$/,
    nav: 'productos',
    help: 'productos',
    permission: 'business.view',
    render: (main) => renderProducts(main, { user }),
  },
  {
    pattern: /^#\/inventario$/,
    nav: 'inventario',
    help: 'inventario',
    permission: 'business.view',
    render: (main) => renderInventory(main, { user }),
  },
  {
    pattern: /^#\/inventario\/(\d+)$/,
    nav: 'inventario',
    help: 'historial-de-un-producto',
    permission: 'business.view',
    render: (main, [id]) => renderProduct(main, { user, id: Number(id), from: 'inventario' }),
  },
  {
    pattern: /^#\/entrada(?:\/(\d+))?$/,
    nav: 'entrada',
    help: 'registrar-mercaderia',
    permission: 'inventory.entry',
    render: (main, [id]) => renderEntry(main, { user, productId: id ? Number(id) : null }),
  },
  {
    pattern: /^#\/productos\/(\d+)$/,
    nav: 'productos',
    help: 'unidades-y-fracciones',
    permission: 'business.view',
    render: (main, [id]) => renderProduct(main, { user, id: Number(id) }),
  },
  {
    pattern: /^#\/servicios$/,
    nav: 'servicios',
    help: 'servicios',
    permission: 'business.view',
    render: (main) => renderServices(main, { user }),
  },
  {
    pattern: /^#\/categorias-y-unidades$/,
    nav: 'catalogos',
    help: 'categorias-y-unidades',
    permission: 'business.view',
    render: (main) => renderCatalogs(main, { user }),
  },
  { pattern: /^#\/auditoria$/, nav: 'auditoria', help: 'auditoria', permission: 'audit.view', render: renderAudit },
  {
    pattern: /^#\/configuracion$/,
    nav: 'configuracion',
    help: 'configuracion',
    permission: 'settings.manage',
    render: (main) => renderSettings(main, { user, onBranchNameChanged }),
  },
  {
    pattern: /^#\/impresora$/,
    nav: 'impresora',
    help: 'configurar-la-impresora',
    permission: 'printer.manage',
    render: (main) => renderPrinter(main, { user }),
  },
  // Sin página de ayuda propia: el manual no menciona el respaldo externo. F1 abre el índice.
  { pattern: /^#\/respaldo-externo$/, nav: 'respaldo', help: 'ayuda', permission: 'tools.technical', render: renderCloud },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', help: 'ayuda', render: renderHelpIndex },
  {
    pattern: /^#\/ayuda\/([a-z-]+)$/,
    nav: 'ayuda',
    help: 'ayuda',
    render: (main, [key]) => renderHelpPage(main, { key, backHref: helpBackHref, user }),
  },
];
const LOGIN_HASH = '#/entrar';
const LOGIN_HELP_HASH = '#/ayuda/iniciar-sesion';
const CHANGE_HASH = '#/cambiar-clave';
// Cada cuánto se revisa la inactividad y, como mucho, se avisa a la capa de datos que la persona sigue usando la app.
const idleCheckMs = (minutes) => Math.min(15_000, minutes * 15_000);

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const app = document.getElementById('app');
let settings = { branchName: null, theme: null };
let user = null;
let main;
// Última pantalla que no es una página de ayuda (puede ser el índice), para que Volver regrese a ella.
let backHref = '#/inicio';
// A dónde vuelve la página de ayuda abierta: a la guía si se abrió desde ella, si no a backHref.
let helpBackHref = backHref;
let currentHash = null;
// Pantalla en la que estaba la persona cuando se cerró su sesión: se vuelve a ella solo si entra la misma persona.
const NO_RESUME = { userId: null, hash: '#/inicio' };
let resume = NO_RESUME;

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
  try {
    settings = await call('settings.setTheme', { theme: effectiveTheme() === 'dark' ? 'light' : 'dark' });
    applyTheme();
  } catch (error) {
    showError(error);
  }
}

const allowed = (item) => !item.permission || can(user, item.permission);

function findRoute(hash) {
  return ROUTES.find((r) => r.pattern.test(hash)) ?? null;
}

// Se calcula con la dirección del momento: un F1 justo después de cambiar de pantalla abre la ayuda correcta.
function openScreenHelp() {
  if (!user || user.mustChangePassword) {
    location.hash = LOGIN_HELP_HASH;
    return;
  }
  const hash = location.hash || '#/inicio';
  const match = findRoute(hash);
  const help = typeof match?.help === 'function' ? match.help(match.pattern.exec(hash).slice(1)) : match?.help;
  // Con una ventana abierta, la ayuda va en un panel y la ventana queda como estaba.
  if (isModalOpen()) openHelpPanel(help ?? 'ayuda');
  else location.hash = `#/ayuda/${help ?? 'ayuda'}`;
}

const idle = {
  minutes: 15,
  lastActivity: 0,
  lastTouch: 0,
  timer: null,
  checking: false,
  start(minutes) {
    this.stop();
    this.checking = false;
    this.minutes = minutes;
    this.lastActivity = Date.now();
    this.lastTouch = this.lastActivity;
    this.timer = setInterval(() => this.check(), idleCheckMs(minutes));
  },
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  },
  // El aviso sale al momento: si esperara a la revisión, la capa de datos cerraría la sesión tarde.
  activity() {
    this.lastActivity = Date.now();
    if (this.timer && this.lastActivity - this.lastTouch >= idleCheckMs(this.minutes)) this.touch();
  },
  touch() {
    this.lastTouch = Date.now();
    call('session.touch').catch(() => {});
  },
  async check() {
    if (this.checking) return;
    const now = Date.now();
    // Con la hora atrasada la última revisión queda en el futuro y el uso no avisa a la capa de datos: se le pregunta.
    const clockBack = now < this.lastTouch;
    if (!clockBack && now - this.lastActivity < this.minutes * 60_000) {
      if (this.lastActivity > this.lastTouch) this.touch();
      return;
    }
    // La capa de datos decide. Si para ella la sesión sigue abierta, la pantalla queda como está y se revisa de nuevo.
    this.checking = true;
    try {
      const status = await call('session.status');
      if (status.user?.id !== user?.id) showFor(status, { expired: true });
      else if (clockBack) this.lastTouch = now;
    } catch (error) {
      showError(error);
    } finally {
      this.checking = false;
    }
  },
};

for (const type of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
  document.addEventListener(type, () => idle.activity(), { capture: true, passive: true });
}

const navLink = (item) =>
  h(
    'a',
    { href: item.href, dataset: { nav: item.key } },
    icon(item.icon),
    h('span', {}, item.label),
    item.badge ? h('span', { class: 'nav-badge' }) : null,
  );

// Productos con alguna alerta, junto a Inventario en el menú. Solo cuenta la respuesta del último pedido, y un fallo
// deja el número anterior: no impide trabajar.
let attentionRequest = 0;

function showAttention(count) {
  attentionRequest += 1;
  const badge = app.querySelector('.nav-badge');
  badge?.replaceChildren(...(count ? [String(count), h('span', { class: 'visually-hidden' }, ` ${attentionLabel(count)}`)] : []));
}

async function updateAttention() {
  if (!app.querySelector('.nav-badge')) return;
  const mine = (attentionRequest += 1);
  try {
    const { attention } = await call('inventory.summary', {});
    if (mine === attentionRequest) showAttention(attention);
  } catch (error) {
    if (!(error instanceof ApiError)) reportError(error);
  }
}

onAttentionChanged((count) => (count === null ? updateAttention() : showAttention(count)));

function openChangePassword() {
  openFormModal({
    title: 'Cambiar la clave',
    size: 'md',
    defs: changePasswordFields(),
    submitLabel: 'Guardar clave',
    send: ({ currentPassword, newPassword }) => call('session.changePassword', { currentPassword, newPassword }),
    done: () => toast('Clave cambiada.'),
  });
}

// Vuelve a pedir el usuario de la sesión y dibuja de nuevo el menú, por ejemplo después de cambiar el propio nombre.
async function refreshSession() {
  try {
    showFor(await call('session.status'));
  } catch (error) {
    showError(error);
  }
}

const branchLabel = (branchName) =>
  h(
    'div',
    { class: 'topbar-branch' },
    h('span', { class: 'topbar-label', 'aria-hidden': 'true' }, icon('branch')),
    h('span', { class: 'visually-hidden' }, 'Sucursal:'),
    h('span', { class: 'branch-name' }, branchName),
  );

// Solo cambia el nombre de arriba: la pantalla abierta y el foco quedan donde estaban.
function onBranchNameChanged(branchName) {
  settings = { ...settings, branchName };
  const name = app.querySelector('.topbar .branch-name');
  if (name) name.textContent = branchName;
  else app.querySelector('.topbar')?.prepend(branchLabel(branchName));
}

async function logout() {
  try {
    await call('session.logout');
  } catch (error) {
    reportError(error);
  }
  showFor({ user: null }, { remember: false });
}

function renderShell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const sidebar = h(
    'div',
    { class: 'sidebar' },
    h(
      'div',
      { class: 'sidebar-brand' },
      h(
        'a',
        { href: '#/inicio', class: 'brand-link' },
        brandMark(),
        // El alt del logo ya dice el nombre: el lector de pantalla no lo repite.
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
      groupNav(NAV.filter(allowed)).flatMap((group) => [h('p', { class: 'nav-group' }, group.name), ...group.items.map(navLink)]),
    ),
    h('div', { class: 'sidebar-foot' }, h('nav', { class: 'nav', 'aria-label': 'Ayuda' }, FOOT_NAV.map(navLink))),
  );
  const userMenu = createMenu({
    label: user.fullName,
    items: [
      { label: 'Cambiar la clave', onSelect: openChangePassword },
      { label: 'Cerrar sesión', onSelect: logout },
    ],
  });
  // Excepción a RD-31: la app no sincroniza con nadie y el respaldo es silencioso, así que no muestra estado de sincronización.
  const topbar = h(
    'header',
    { class: 'topbar' },
    settings.branchName ? branchLabel(settings.branchName) : null,
    h(
      'div',
      { class: 'topbar-tools' },
      withTooltip(
        h('button', { type: 'button', class: 'btn icon-only', 'aria-label': 'Ayuda', onclick: openScreenHelp }, icon('help')),
        'Ayuda de esta pantalla (F1)',
      ),
      withTooltip(
        h(
          'button',
          {
            type: 'button',
            class: 'btn icon-only theme-toggle',
            'aria-label': 'Modo oscuro',
            'aria-pressed': String(effectiveTheme() === 'dark'),
            onclick: toggleTheme,
          },
          icon('moon'),
        ),
        'Cambiar entre colores claros y oscuros',
      ),
      h('div', { class: 'topbar-user' }, h('span', { class: 'visually-hidden' }, 'Usuario:'), userMenu.el),
    ),
  );
  const skip = h(
    'a',
    {
      class: 'skip-link',
      href: '#main',
      onclick: (event) => {
        event.preventDefault();
        main.focus();
      },
    },
    'Ir al contenido',
  );
  app.replaceChildren(skip, h('div', { class: 'shell' }, sidebar, h('div', { class: 'workspace' }, topbar, main)));
}

function route({ focus = false } = {}) {
  // La pantalla queda siempre en la dirección: el log de errores la toma de ahí.
  if (!location.hash || location.hash === LOGIN_HASH) history.replaceState(null, '', '#/inicio');
  const hash = location.hash;
  const match = findRoute(hash);
  if (!match || !allowed(match)) {
    location.replace('#/inicio');
    return;
  }
  if (!hash.startsWith('#/ayuda/')) backHref = hash;
  if (hash !== currentHash) {
    const guideKey = currentHash?.match(/^#\/ayuda\/([a-z-]+)$/)?.[1];
    helpBackHref = guideKey && isGuide(guideKey) ? currentHash : backHref;
    currentHash = hash;
  }
  app.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === match.nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  // Excepción a RD-23: las pantallas no tienen estado "sin conexión" porque nada en ellas depende de internet.
  try {
    match.render(main, match.pattern.exec(hash).slice(1));
  } catch (error) {
    reportError(error);
    renderScreenError(main, { retry: () => route({ focus: true }) });
  }
  window.scrollTo(0, 0);
  // Inicio ya pide el resumen para su panel y le pasa el número al menú.
  if (match.nav !== 'inicio') updateAttention();
  // Al cambiar de pantalla el foco pasa al contenido nuevo, salvo que la pantalla ya lo puso en un campo, como Vender.
  if (focus && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
}

// La ayuda para entrar, sin el menú: lo único que se abre sin sesión o antes del cambio obligatorio de la clave.
function renderBareHelp(backHref) {
  main = h('main', { id: 'main', tabindex: '-1' });
  app.replaceChildren(main);
  renderHelpPage(main, { key: 'iniciar-sesion', backHref });
  main.focus({ preventScroll: true });
}

function renderSignedOut(message = '') {
  if (location.hash === LOGIN_HELP_HASH) {
    renderBareHelp(LOGIN_HASH);
    return;
  }
  if (location.hash !== LOGIN_HASH) history.replaceState(null, '', LOGIN_HASH);
  renderLogin(app, { message, helpHref: LOGIN_HELP_HASH, onDone: (status) => showFor(status) });
}

function renderPasswordRequired() {
  if (location.hash === LOGIN_HELP_HASH) {
    renderBareHelp(CHANGE_HASH);
    return;
  }
  if (location.hash !== CHANGE_HASH) history.replaceState(null, '', CHANGE_HASH);
  renderRequiredPasswordChange(app, {
    user,
    helpHref: LOGIN_HELP_HASH,
    onLogout: logout,
    onDone: (next) => {
      toast('Clave cambiada.');
      showFor(next);
    },
  });
}

// Pantalla que corresponde al estado de la sesión que devolvió la capa de datos.
function showFor(status, { expired = false, message = '', remember = true } = {}) {
  closeHelpPanel();
  closeOpenModal();
  endTour({ quiet: true });
  const previous = user;
  user = status.user;
  // La venta en curso es de quien la armó: otra persona, o nadie, empieza con la venta vacía.
  if (previous?.id !== user?.id) clearSaleDraft();
  // Solo una pantalla con menú vale para volver; la de entrar y la del cambio obligatorio, no.
  if (previous && !previous.mustChangePassword && (!user || user.mustChangePassword)) {
    resume = remember && findRoute(location.hash) ? { userId: previous.id, hash: location.hash } : NO_RESUME;
  }
  if (!user) {
    idle.stop();
    // Quien entre después empieza con las listas en la primera página y sin filtros.
    listMemory.clear();
    renderSignedOut(expired ? SESSION_EXPIRED : message);
    return;
  }
  idle.start(status.idleMinutes);
  if (user.mustChangePassword) {
    renderPasswordRequired();
    return;
  }
  renderShell();
  const entered = !previous || previous.mustChangePassword;
  if (entered) history.replaceState(null, '', resume.userId === user.id ? resume.hash : '#/inicio');
  route({ focus: true });
  if (entered) askToCloseStaleCash();
}

// Al entrar, si la caja de otro día sigue abierta, la pide cerrar antes de empezar el día (plan, Fase 7).
async function askToCloseStaleCash() {
  if (!can(user, 'cash.close')) return;
  try {
    const status = await call('cash.status');
    if (status.state === 'stale' && !document.querySelector('.modal-backdrop') && (await closeStaleCash(status))) route();
  } catch (error) {
    if (!(error instanceof ApiError)) reportError(error);
  }
}

handleSessionClosed(async (error) => {
  if (error.code === 'session_closed') {
    showFor({ user: null }, { message: error.message });
    return;
  }
  try {
    showFor(await call('session.status'));
  } catch (statusError) {
    showError(statusError);
  }
});

async function start() {
  try {
    settings = await call('settings.get');
  } catch (error) {
    // Sin la configuración la app abre igual, con el tema de Windows.
    showError(error);
  }
  applyTheme();
  try {
    if ((await call('setup.status')).needed) {
      renderSetup(app, { onDone: start });
      return;
    }
    showFor(await call('session.status'));
  } catch (error) {
    showError(error);
    renderSignedOut();
  }
}

installErrorHandlers();
watchStickyColumns(document.body);
darkQuery.addEventListener('change', applyTheme);
window.addEventListener('hashchange', () => {
  if (!user) renderSignedOut();
  else if (user.mustChangePassword) renderPasswordRequired();
  else route({ focus: true });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'F1') return;
  event.preventDefault();
  openScreenHelp();
});
await start();
