import { api, onApiEvent, setApiUser } from './api.js';
import { h } from './ui/dom.js';
import { createSelect } from './ui/select.js';
import { createDrawer } from './ui/drawer.js';
import { icon } from './ui/icons.js';
import { brandMark } from './ui/brand.js';
import { discardModal, isModalOpen, openModal, resumeModal, suspendModal } from './ui/modal.js';
import { clearToasts, toast } from './ui/toast.js';
import { errorState, loadingState } from './ui/states.js';
import { can, currentBranch, onMeChange, session, setBranch, setMe } from './state.js';
import { ROLE_LABELS } from './shared/constants.js';
import { idleExpired } from './shared/idle.js';
import { initials } from './shared/text.js';
import {
  SYNC_INTERVAL_MS,
  cacheMe,
  cachedMe,
  clearOfflineCache,
  countsFor,
  hasPendingLogout,
  lastActivity,
  queue,
  refreshCatalog,
  saveLastActivity,
  setPendingLogout,
} from './offline/sync.js';
import { createSyncIndicator, isQueuePanelOpen, openQueuePanel } from './views/sync-status.js';
import { OFFLINE_ENTRY_MESSAGE, renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { renderInventory } from './views/inventory.js';
import { renderProduct } from './views/product.js';
import { renderExpiring } from './views/expiring.js';
import { renderOperations } from './views/operations.js';
import { renderAdmin } from './views/admin.js';
import { renderReports } from './views/reports.js';
import { renderHelp } from './views/help.js';
import { renderDesigns } from './views/designs.js';
import { openEntryModal, openOutputModal } from './views/forms.js';

const app = document.getElementById('app');
let main;
let offlineBanner;
let branchSlot;
let syncIndicator;
let drawer;
// Rol con el que se dibujó la barra; si cambia al reconectar, se vuelve a dibujar.
let shellRole = null;
let currentScreen = 'inicio';
// Usuario que tenía un formulario abierto cuando venció la sesión.
let suspendedFormUserId = null;
let lastActivityAt = null;
let lastActivitySavedAt = 0;
const ACTIVITY_SAVE_MS = 30_000;
const IDLE_CHECK_MS = 15_000;
// Mismo corte que en app.css: debajo de este ancho el menú lateral es un cajón.
const DRAWER_QUERY = '(max-width: 79.9375rem)';
const USER_CHANGED_MESSAGE = 'En este navegador se entró con otro usuario. Iniciar sesión de nuevo para seguir.';
const USER_CHANGED_FORM_MESSAGE =
  'En este navegador se entró con otro usuario. Al iniciar sesión de nuevo con el mismo usuario, el formulario vuelve con lo escrito.';

const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', render: renderHome },
  { pattern: /^#\/inventario$/, nav: 'inventario', render: renderInventory },
  { pattern: /^#\/producto\/([\w-]+)$/, nav: 'inventario', keys: ['id'], render: renderProduct },
  { pattern: /^#\/vencimientos$/, nav: 'vencimientos', render: renderExpiring },
  { pattern: /^#\/movimientos$/, nav: 'movimientos', render: renderOperations },
  { pattern: /^#\/reportes(?:\/(\w+))?$/, nav: 'reportes', keys: ['tab'], permission: 'reports.view', render: renderReports },
  { pattern: /^#\/admin(?:\/(\w+))?$/, nav: 'admin', keys: ['tab'], permission: 'catalog.manage', render: renderAdmin },
  { pattern: /^#\/disenos(?:\/(\w+))?$/, nav: 'disenos', keys: ['tab'], permission: 'designs.view', render: renderDesigns },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', render: renderHelp },
];

function navItems() {
  return [
    { key: 'inicio', href: '#/inicio', label: 'Inicio', icon: 'home' },
    { key: 'inventario', href: '#/inventario', label: 'Inventario', icon: 'inventory' },
    { key: 'vencimientos', href: '#/vencimientos', label: 'Vencimientos', icon: 'expiring' },
    { key: 'movimientos', href: '#/movimientos', label: 'Movimientos', icon: 'operations' },
    can('reports.view') ? { key: 'reportes', href: '#/reportes', label: 'Reportes', icon: 'reports' } : null,
    can('catalog.manage') ? { key: 'admin', href: '#/admin', label: 'Administración', icon: 'admin' } : null,
    can('designs.view') ? { key: 'disenos', href: '#/disenos', label: 'Diseños', icon: 'designs' } : null,
    { key: 'ayuda', href: '#/ayuda', label: 'Ayuda', icon: 'help' },
  ].filter(Boolean);
}

// Sin conexión, el cierre queda pendiente y se envía antes de volver a usar la sesión (RD-37).
async function endServerSession() {
  await clearOfflineCache();
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    await setPendingLogout(true);
  }
}

// Devuelve false si queda un cierre de sesión pendiente que todavía no se pudo enviar.
async function flushPendingLogout() {
  if (!(await hasPendingLogout())) return true;
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    return false;
  }
  await setPendingLogout(false);
  return true;
}

async function logout() {
  await endServerSession();
  session.me = null;
  session.offline = false;
  showLogin();
}

// La hora en memoria es exacta; en el navegador se guarda como mucho cada 30 segundos.
function recordActivity() {
  if (!session.me) return;
  lastActivityAt = Date.now();
  if (lastActivityAt - lastActivitySavedAt < ACTIVITY_SAVE_MS) return;
  lastActivitySavedAt = lastActivityAt;
  saveLastActivity(lastActivityAt);
}

// Si había un formulario abierto, se oculta con lo escrito hasta que el mismo usuario vuelva a entrar.
function expireSession(message, formMessage) {
  const hadForm = suspendModal();
  suspendedFormUserId = hadForm ? session.me.user.id : null;
  session.me = null;
  session.offline = false;
  clearToasts();
  showLogin(hadForm ? formMessage : message);
}

// La sesión del servidor es la misma en todas las pestañas: antes de cerrarla se revisa el último
// uso guardado por cualquiera de ellas, no solo el de esta.
async function checkIdle() {
  if (!session.me || !idleExpired(lastActivityAt, session.me.idleMinutes)) return;
  const shared = await lastActivity();
  if (!session.me) return;
  if (!idleExpired(shared, session.me.idleMinutes)) {
    lastActivityAt = shared;
    return;
  }
  expireSession(
    'La sesión terminó por inactividad. Iniciar sesión de nuevo.',
    'La sesión terminó por inactividad. Al iniciar sesión de nuevo con el mismo usuario, el formulario vuelve con lo escrito.',
  );
  endServerSession();
}

// Lo que falta subir no se borra al salir: queda para cuando ese usuario vuelva a entrar.
async function requestLogout() {
  closeDrawer();
  const { user } = session.me;
  const counts = await countsFor(user.id);
  const left = counts.pending + counts.failed;
  if (!left) return logout();
  openModal({
    title: 'Cerrar sesión',
    size: 'sm',
    submitLabel: 'Cerrar sesión',
    busyLabel: 'Cerrando...',
    body: h(
      'p',
      {},
      left === 1
        ? `Queda 1 operación de ${user.fullName} sin subir. Sigue guardada en este navegador y se sube cuando ${user.fullName} vuelva a entrar en este equipo con internet.`
        : `Quedan ${left} operaciones de ${user.fullName} sin subir. Siguen guardadas en este navegador y se suben cuando ${user.fullName} vuelva a entrar en este equipo con internet.`,
    ),
    onSubmit: async () => {
      await logout();
    },
  });
}

// Si el cajón estaba abierto, el foco pasa al contenido; si no, quedaría en body al ocultarse el menú.
function closeDrawer() {
  if (drawer?.close()) main?.focus();
}

function isOffline() {
  return session.offline || navigator.onLine === false;
}

function showConnection(online) {
  if (offlineBanner) offlineBanner.hidden = online && !session.offline;
}

// Con la app abierta sin conexión, al volver internet se confirma la sesión con el servidor.
async function reconnect() {
  let me;
  try {
    me = await api('/api/auth/me');
  } catch {
    return false;
  }
  // Mientras esta pestaña estaba sin conexión, en otra se pudo entrar con otro usuario.
  if (me.user.id !== session.me?.user.id) {
    expireSession(USER_CHANGED_MESSAGE, USER_CHANGED_FORM_MESSAGE);
    return true;
  }
  session.offline = false;
  setMe(me);
  const roleChanged = me.user.role !== shellRole;
  if (roleChanged) renderShell();
  showConnection(true);
  refreshCatalog(session.branchId);
  if (roleChanged || !isModalOpen()) route();
  return true;
}

// Un solo aviso por sincronización; la lista de operaciones sin subir ya muestra lo mismo.
function syncMessage({ sent, failed }) {
  const parts = [];
  if (sent)
    parts.push(
      sent === 1 ? '1 operación guardada sin conexión ya se subió.' : `${sent} operaciones guardadas sin conexión ya se subieron.`,
    );
  if (failed) {
    parts.push(
      failed === 1
        ? '1 operación no se pudo subir. El detalle está en el botón de sincronización, arriba a la derecha.'
        : `${failed} operaciones no se pudieron subir. El detalle está en el botón de sincronización, arriba a la derecha.`,
    );
  }
  return parts.join(' ');
}

let syncing = false;
async function syncTick() {
  if (!session.me || syncing) return;
  syncing = true;
  try {
    if (session.offline && !(await reconnect())) return;
    const userId = session.me?.user.id;
    if (!userId || !(await countsFor(userId)).pending) return;
    const result = await queue.sync(userId);
    // La cookie ya es de otro usuario que entró en otra pestaña; si esta pestaña sigue con el mismo, queda vencida.
    if (result.status === 'user_changed' && session.me?.user.id === userId) {
      expireSession(USER_CHANGED_MESSAGE, USER_CHANGED_FORM_MESSAGE);
      return;
    }
    if (result.sent) refreshCatalog(session.branchId);
    const message = syncMessage(result);
    if (message && !isQueuePanelOpen()) toast(message, { type: result.failed ? 'error' : 'info', key: 'sync' });
  } catch (error) {
    reportError(error);
  } finally {
    syncing = false;
  }
}

// Cambia la sucursal de trabajo y baja su catálogo para trabajar sin conexión.
function switchBranch(branchId) {
  setBranch(branchId);
  refreshCatalog(branchId);
}

function branchControl() {
  return can('branches.all')
    ? createSelect({
        ariaLabel: 'Sucursal',
        options: session.me.branches.map((b) => ({ value: b.id, label: b.name })),
        value: session.branchId,
        onChange: (value) => {
          switchBranch(value);
          // El producto abierto es de la sucursal anterior: cada sucursal tiene su propio catálogo.
          if (location.hash.startsWith('#/producto/')) location.hash = '#/inventario';
          else route();
        },
      }).el
    : h('span', { class: 'branch-name' }, currentBranch()?.name ?? '');
}

function renderShell() {
  drawer?.destroy();
  branchSlot = h('span', { class: 'branch-slot' }, branchControl());
  syncIndicator?.destroy();
  const { user } = session.me;
  const canRegister = can('inventory.entry') || can('inventory.output');
  shellRole = user.role;
  syncIndicator = createSyncIndicator({
    userId: user.id,
    hideWhenEmpty: !canRegister,
    onOpen: () => openQueuePanel({ userId: user.id, isOffline, syncNow: syncTick, canDiscardOthers: can('users.manage') }),
  });
  offlineBanner = h(
    'div',
    { class: 'banner banner-offline', role: 'status', hidden: !isOffline() },
    canRegister
      ? 'Sin conexión con el servidor. Las entradas y salidas se guardan en este navegador y se suben solas al volver internet. Lo demás necesita conexión.'
      : 'Sin conexión con el servidor. Se muestra lo guardado en este equipo; para ver la información al día hace falta internet.',
  );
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
  const sidebar = h(
    'div',
    { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'sidebar-brand' }, closeButton, h('a', { href: '#/inicio', class: 'brand-link', onclick: closeDrawer }, brandMark())),
    h(
      'nav',
      { class: 'nav', 'aria-label': 'Secciones' },
      // Tocar la sección en la que ya se está no cambia la dirección, así que el cajón se cierra aquí.
      navItems().map((item) =>
        h('a', { href: item.href, dataset: { nav: item.key }, onclick: closeDrawer }, icon(item.icon), h('span', {}, item.label)),
      ),
    ),
    h(
      'div',
      { class: 'sidebar-foot' },
      h('p', { class: 'sidebar-user' }, `${user.fullName} · ${ROLE_LABELS[user.role]}`),
      h('button', { type: 'button', class: 'btn btn-on-brand', onclick: requestLogout }, icon('logout'), 'Cerrar sesión'),
    ),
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
        { class: can('branches.all') ? 'topbar-branch has-select' : 'topbar-branch' },
        h('span', { class: 'topbar-label', 'aria-hidden': 'true' }, icon('branch'), 'Sucursal'),
        h('span', { class: 'visually-hidden' }, 'Sucursal:'),
        branchSlot,
      ),
      h(
        'div',
        { class: 'topbar-tools' },
        syncIndicator.el,
        h(
          'div',
          { class: 'user-card' },
          h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(user.fullName)),
          h(
            'span',
            { class: 'user-meta' },
            h('span', { class: 'user-name' }, user.fullName),
            h('span', { class: 'user-role' }, ROLE_LABELS[user.role]),
          ),
        ),
      ),
    ),
    offlineBanner,
    main,
  );
  // El enlace no cambia la dirección: #main no es una pantalla y el router lo mandaría a Inicio.
  const skip = h('a', { class: 'skip-link', href: '#main', onclick: (event) => (event.preventDefault(), main.focus()) }, 'Ir al contenido');
  app.replaceChildren(skip, h('div', { class: 'shell' }, sidebar, overlay, workspace));
  drawer = createDrawer({ panel: sidebar, toggle: menuButton, overlay, background: workspace, query: DRAWER_QUERY });
}

// Los enlaces de Reportes llevan la sucursal (?sucursal=id). Se cambia la sucursal elegida y se quita de la
// dirección: si quedara, al elegir otra sucursal arriba la pantalla volvería a la del enlace.
function applyBranchFromLink(path, query) {
  const branchId = query.get('sucursal');
  query.delete('sucursal');
  history.replaceState(null, '', query.toString() ? `${path}?${query}` : path);
  if (!can('branches.all') || branchId === session.branchId || !session.me.branches.some((b) => b.id === branchId)) return;
  switchBranch(branchId);
  branchSlot?.replaceChildren(branchControl());
}

async function route() {
  if (!session.me || !main) return;
  const hash = location.hash || '#/inicio';
  const [path, queryString = ''] = hash.split('?');
  const match = ROUTES.map((r) => ({ r, m: r.pattern.exec(path) })).find((x) => x.m);
  if (!match || (match.r.permission && !can(match.r.permission))) {
    location.hash = '#/inicio';
    return;
  }
  const query = new URLSearchParams(queryString);
  if (query.has('sucursal')) applyBranchFromLink(path, query);
  const params = {};
  (match.r.keys ?? []).forEach((key, i) => (params[key] = match.m[i + 1]));
  currentScreen = path;
  closeDrawer();
  app
    .querySelectorAll('[data-nav]')
    .forEach((a) => (a.dataset.nav === match.r.nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (!session.branchId) {
    main.replaceChildren(
      h(
        'div',
        { class: 'panel' },
        h(
          'p',
          {},
          can('settings.manage')
            ? 'Todavía no hay sucursales. Crear una en Administración, Sucursales.'
            : 'Este usuario no tiene una sucursal activa. Pedir al superadmin que la revise.',
        ),
      ),
    );
    if (match.r.nav !== 'admin') return;
  }
  const refresh = () => route();
  // Cada pantalla se dibuja en su propio contenedor: si se cambia de sección mientras carga, la
  // anterior termina de dibujarse en un contenedor que ya no está en la página.
  const screen = h('div', { class: 'screen' });
  main.replaceChildren(screen);
  try {
    await match.r.render(screen, { params, query, refresh });
  } catch (error) {
    reportError(error);
    if (screen.isConnected) {
      screen.replaceChildren(errorState({ message: 'Algo falló al mostrar esta pantalla. Volver a intentar o ir a Inicio.' }, refresh));
    }
  }
}

async function start() {
  app.replaceChildren(loadingState('Abriendo...'));
  if (!(await flushPendingLogout())) {
    app.replaceChildren(errorState({ message: OFFLINE_ENTRY_MESSAGE }, start));
    return;
  }
  try {
    const me = await api('/api/auth/me');
    session.offline = false;
    setMe(me);
  } catch (error) {
    if (error.status === 401) {
      await clearOfflineCache();
      return showLogin();
    }
    const saved = error.offline ? await cachedMe() : null;
    if (saved && idleExpired(await lastActivity(), saved.idleMinutes)) {
      await clearOfflineCache();
      app.replaceChildren(errorState({ message: 'La sesión terminó por inactividad. Para entrar de nuevo hace falta internet.' }, start));
      return;
    }
    if (!saved) {
      app.replaceChildren(errorState(error.offline ? { message: OFFLINE_ENTRY_MESSAGE } : error, start));
      return;
    }
    // Excepción a RD-31: sin conexión se entra con el usuario guardado en el navegador, como pidió Moises.
    session.offline = true;
    setMe(saved);
  }
  lastActivitySavedAt = 0;
  recordActivity();
  if (!session.offline) refreshCatalog(session.branchId);
  queue.resume();
  renderShell();
  if (!location.hash || location.hash === '#/') history.replaceState(null, '', '#/inicio');
  await route();
  if (suspendedFormUserId) {
    if (suspendedFormUserId === session.me.user.id) {
      resumeModal('Sesión iniciada de nuevo. Lo escrito sigue aquí; revisar los datos y volver a guardar.');
    } else {
      discardModal();
    }
    suspendedFormUserId = null;
  }
  syncTick();
}

function showLogin(message) {
  setApiUser(null);
  main = null;
  drawer?.destroy();
  drawer = null;
  syncIndicator?.destroy();
  syncIndicator = null;
  renderLogin(app, {
    message,
    onLogin: start,
    beforeLogin: async () => ((await flushPendingLogout()) ? null : OFFLINE_ENTRY_MESSAGE),
  });
}

function reportError(error) {
  const payload = { screen: currentScreen, message: String(error?.message ?? error), stack: String(error?.stack ?? '') };
  fetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).catch(
    () => {},
  );
}

// El servidor ya cerró la sesión: se borra el usuario guardado para no volver a entrar sin conexión con ella.
onApiEvent('unauthenticated', (message) => {
  if (!session.me) return;
  clearOfflineCache();
  expireSession(
    message ?? 'La sesión terminó. Iniciar sesión de nuevo.',
    'La sesión terminó. Al iniciar sesión de nuevo con el mismo usuario, el formulario vuelve con lo escrito.',
  );
});
// La cookie de sesión no se borra aquí: es del otro usuario, que sigue trabajando en otra pestaña.
onApiEvent('userChanged', (message) => {
  if (!session.me) return;
  expireSession(message ?? USER_CHANGED_MESSAGE, USER_CHANGED_FORM_MESSAGE);
});
// Al crear o desactivar sucursales desde Administración, el selector se actualiza sin recargar.
onMeChange((me) => {
  setApiUser(me.user.id);
  if (branchSlot && session.me) branchSlot.replaceChildren(branchControl());
  if (!session.offline) cacheMe(me);
});
onApiEvent('connection', (online) => {
  showConnection(online);
  if (online && session.offline) syncTick();
});
window.addEventListener('offline', () => showConnection(false));
window.addEventListener('online', () => {
  showConnection(true);
  syncTick();
});
setInterval(syncTick, SYNC_INTERVAL_MS);
setInterval(checkIdle, IDLE_CHECK_MS);
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, recordActivity, { capture: true, passive: true });
// El service worker guarda los archivos de la app para poder abrirla sin conexión.
navigator.serviceWorker?.register('/sw.js').catch((error) => reportError(error));

window.addEventListener('error', (event) => {
  reportError(event.error ?? event.message);
  toast('Algo falló en esta pantalla. Se puede seguir trabajando; si se repite, recargar la página.', { type: 'error' });
});
window.addEventListener('unhandledrejection', (event) => {
  reportError(event.reason);
  toast('Algo falló en esta pantalla. Se puede seguir trabajando; si se repite, recargar la página.', { type: 'error' });
});

document.addEventListener('keydown', (event) => {
  if (!session.me || !main || isModalOpen()) return;
  const typing = event.target.closest?.('input, textarea, [role="combobox"]');
  if (event.key === '/' && !typing) {
    event.preventDefault();
    closeDrawer();
    if (location.hash !== '#/inventario') location.hash = '#/inventario';
    setTimeout(() => document.querySelector('[data-shortcut="search"]')?.focus(), 50);
  } else if (event.altKey && (event.key === 'e' || event.key === 'E') && can('inventory.entry')) {
    event.preventDefault();
    closeDrawer();
    openEntryModal({ onDone: route });
  } else if (event.altKey && (event.key === 's' || event.key === 'S') && can('inventory.output')) {
    event.preventDefault();
    closeDrawer();
    openOutputModal({ onDone: route });
  }
});

window.addEventListener('hashchange', route);
start();
