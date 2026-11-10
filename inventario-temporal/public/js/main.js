import { api, onApiEvent } from './api.js';
import { h } from './ui/dom.js';
import { createSelect } from './ui/select.js';
import { discardModal, isModalOpen, openModal, resumeModal, suspendModal } from './ui/modal.js';
import { toast } from './ui/toast.js';
import { errorState, loadingState } from './ui/states.js';
import { can, currentBranch, onMeChange, session, setBranch, setMe } from './state.js';
import { todayLocal } from './shared/format.js';
import { SYNC_INTERVAL_MS, cacheMe, cachedMe, clearOfflineCache, countsFor, queue, refreshCatalog } from './offline/sync.js';
import { createSyncIndicator, openQueuePanel } from './views/sync-status.js';
import { renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { renderInventory } from './views/inventory.js';
import { renderProduct } from './views/product.js';
import { renderOperations } from './views/operations.js';
import { renderAdmin } from './views/admin.js';
import { renderHelp } from './views/help.js';
import { openEntryModal, openOutputModal } from './views/forms.js';

const app = document.getElementById('app');
let main;
let offlineBanner;
let branchSlot;
let syncIndicator;
let currentScreen = 'inicio';
// Usuario que tenía un formulario abierto cuando venció la sesión.
let suspendedFormUserId = null;

const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', render: renderHome },
  { pattern: /^#\/inventario$/, nav: 'inventario', render: renderInventory },
  { pattern: /^#\/producto\/([\w-]+)$/, nav: 'inventario', keys: ['id'], render: renderProduct },
  { pattern: /^#\/movimientos$/, nav: 'movimientos', render: renderOperations },
  { pattern: /^#\/admin(?:\/(\w+))?$/, nav: 'admin', keys: ['tab'], permission: 'users.manage', render: renderAdmin },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', render: renderHelp },
];

function navItems() {
  return [
    { key: 'inicio', href: '#/inicio', label: 'Inicio' },
    { key: 'inventario', href: '#/inventario', label: 'Inventario' },
    { key: 'movimientos', href: '#/movimientos', label: 'Movimientos' },
    can('users.manage') ? { key: 'admin', href: '#/admin/usuarios', label: 'Administración' } : null,
    { key: 'ayuda', href: '#/ayuda', label: 'Ayuda' },
  ].filter(Boolean);
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // Si no hay conexión igual se vuelve a la pantalla de entrada.
  }
  await clearOfflineCache();
  session.me = null;
  session.offline = false;
  showLogin();
}

// Lo que falta subir no se borra al salir: queda para cuando ese usuario vuelva a entrar.
async function requestLogout() {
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
  session.offline = false;
  setMe(me);
  showConnection(true);
  refreshCatalog(session.branchId);
  if (!isModalOpen()) route();
  return true;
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
    if (result.sent) {
      toast(
        result.sent === 1
          ? '1 operación guardada sin conexión ya se subió.'
          : `${result.sent} operaciones guardadas sin conexión ya se subieron.`,
      );
      refreshCatalog(session.branchId);
    }
    if (result.failed) {
      toast(
        result.failed === 1
          ? '1 operación no se pudo subir. Revisarla en el estado de sincronización, arriba a la derecha.'
          : `${result.failed} operaciones no se pudieron subir. Revisarlas en el estado de sincronización, arriba a la derecha.`,
        { type: 'error' },
      );
    }
  } catch (error) {
    reportError(error);
  } finally {
    syncing = false;
  }
}

function branchControl() {
  return can('branches.all')
    ? createSelect({
        ariaLabel: 'Sucursal',
        options: session.me.branches.map((b) => ({ value: b.id, label: b.name })),
        value: session.branchId,
        onChange: (value) => {
          setBranch(value);
          refreshCatalog(value);
          route();
        },
      }).el
    : h('span', { class: 'muted' }, currentBranch()?.name ?? '');
}

function renderShell() {
  branchSlot = h('span', { class: 'branch-slot' }, branchControl());
  syncIndicator?.destroy();
  const userId = session.me.user.id;
  syncIndicator = createSyncIndicator({
    userId,
    onOpen: () => openQueuePanel({ userId, isOffline, syncNow: syncTick }),
  });
  offlineBanner = h(
    'div',
    { class: 'banner banner-offline', role: 'status', hidden: !isOffline() },
    'Sin conexión con el servidor. Las entradas y salidas se guardan en este navegador y se suben solas al volver internet. Lo demás necesita conexión.',
  );
  main = h('main', { id: 'main', tabindex: '-1' });
  app.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      h(
        'div',
        { class: 'topbar-inner' },
        h('a', { class: 'brand', href: '#/inicio' }, 'Inventario'),
        h(
          'div',
          { class: 'topbar-tools' },
          h('span', { class: 'visually-hidden' }, 'Sucursal:'),
          branchSlot,
          syncIndicator.el,
          h('span', { class: 'small' }, session.me.user.fullName),
          h('button', { type: 'button', class: 'btn btn-small', onclick: requestLogout }, 'Cerrar sesión'),
        ),
      ),
      h(
        'nav',
        { class: 'nav', 'aria-label': 'Secciones' },
        navItems().map((item) => h('a', { href: item.href, dataset: { nav: item.key } }, item.label)),
      ),
    ),
    offlineBanner,
    main,
  );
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
  const params = {};
  (match.r.keys ?? []).forEach((key, i) => (params[key] = match.m[i + 1]));
  currentScreen = path;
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
            : 'Este usuario no tiene una sucursal activa. Pedir al administrador que la revise.',
        ),
      ),
    );
    if (match.r.nav !== 'admin') return;
  }
  const refresh = () => route();
  try {
    await match.r.render(main, { params, query: new URLSearchParams(queryString), refresh });
  } catch (error) {
    reportError(error);
    main.replaceChildren(errorState({ message: 'Algo falló al mostrar esta pantalla. Volver a intentar o ir a Inicio.' }, refresh));
  }
}

async function start() {
  app.replaceChildren(loadingState('Abriendo...'));
  try {
    const me = await api('/api/auth/me');
    session.offline = false;
    setMe(me);
  } catch (error) {
    if (error.status === 401) return showLogin();
    const saved = error.offline ? await cachedMe() : null;
    if (!saved) {
      app.replaceChildren(
        errorState(
          error.offline ? { message: 'Sin conexión con el servidor. Para entrar en este equipo hace falta internet.' } : error,
          start,
        ),
      );
      return;
    }
    // Excepción a RD-31: sin conexión se entra con el usuario guardado en el navegador, como pidió Moises.
    session.offline = true;
    setMe({ ...saved, today: todayLocal(saved.timeZone) });
  }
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
  main = null;
  renderLogin(app, { message, onLogin: start });
}

function reportError(error) {
  const payload = { screen: currentScreen, message: String(error?.message ?? error), stack: String(error?.stack ?? '') };
  fetch('/api/client-errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }).catch(
    () => {},
  );
}

onApiEvent('unauthenticated', (message) => {
  if (!session.me) return;
  const hadForm = suspendModal();
  suspendedFormUserId = hadForm ? session.me.user.id : null;
  session.me = null;
  showLogin(
    hadForm
      ? 'La sesión terminó. Al iniciar sesión de nuevo con el mismo usuario, el formulario vuelve con lo escrito.'
      : (message ?? 'La sesión terminó. Iniciar sesión de nuevo.'),
  );
});
// Al crear o desactivar sucursales desde Administración, el selector se actualiza sin recargar.
onMeChange((me) => {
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
    if (location.hash !== '#/inventario') location.hash = '#/inventario';
    setTimeout(() => document.querySelector('[data-shortcut="search"]')?.focus(), 50);
  } else if (event.altKey && (event.key === 'e' || event.key === 'E')) {
    event.preventDefault();
    openEntryModal({ onDone: route });
  } else if (event.altKey && (event.key === 's' || event.key === 'S')) {
    event.preventDefault();
    openOutputModal({ onDone: route });
  }
});

window.addEventListener('hashchange', route);
start();
