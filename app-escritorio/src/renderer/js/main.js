import { h } from './ui/dom.js';
import { brandMark } from './ui/brand.js';
import { icon } from './ui/icons.js';
import { withTooltip } from './ui/tooltip.js';
import { createMenu } from './ui/menu.js';
import { closeOpenModal, openModal } from './ui/modal.js';
import { field } from './ui/field.js';
import { toast } from './ui/toast.js';
import { renderHome } from './views/home.js';
import { renderHelpIndex, renderHelpPage } from './views/help.js';
import { renderScreenError } from './views/screen-error.js';
import { changePasswordFields, renderLogin, renderRequiredPasswordChange } from './views/auth.js';
import { renderSetup } from './views/setup.js';
import { ApiError, call, handleSessionClosed } from './api.js';
import { can } from './shared/permissions.js';
import { installErrorHandlers, reportError, showError } from './errors.js';

// permission: la entrada del menú y la pantalla solo existen para quien la tiene (la capa de datos lo vuelve a revisar).
const NAV = [{ key: 'inicio', href: '#/inicio', icon: 'home', label: 'Inicio' }];
const FOOT_NAV = [{ key: 'ayuda', href: '#/ayuda', icon: 'help', label: 'Ayuda' }];
// help: página de ayuda que abre el botón Ayuda (o F1) desde esa pantalla.
const ROUTES = [
  { pattern: /^#\/inicio$/, nav: 'inicio', help: 'inicio', render: renderHome },
  { pattern: /^#\/ayuda$/, nav: 'ayuda', help: 'ayuda', render: renderHelpIndex },
  { pattern: /^#\/ayuda\/([a-z-]+)$/, nav: 'ayuda', help: 'ayuda', render: (main, [key]) => renderHelpPage(main, { key, backHref }) },
];
const LOGIN_HASH = '#/entrar';
const LOGIN_HELP_HASH = '#/ayuda/iniciar-sesion';
// Cada cuánto se revisa la inactividad y se avisa a la capa de datos que la persona sigue usando la app.
const idleCheckMs = (minutes) => Math.min(15_000, minutes * 15_000);

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const app = document.getElementById('app');
let settings = { branchName: null, theme: null };
let user = null;
let main;
// Última pantalla que no es una página de ayuda (puede ser el índice), para que Volver regrese a ella.
let backHref = '#/inicio';
// Pantalla en la que estaba la persona cuando se cerró la sesión, para volver a ella al entrar.
let resumeHash = '#/inicio';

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
  if (!user) {
    location.hash = LOGIN_HELP_HASH;
    return;
  }
  location.hash = `#/ayuda/${findRoute(location.hash || '#/inicio')?.help ?? 'ayuda'}`;
}

const idle = {
  minutes: 15,
  lastActivity: 0,
  lastTouch: 0,
  timer: null,
  start(minutes) {
    this.stop();
    this.minutes = minutes;
    this.lastActivity = Date.now();
    this.lastTouch = this.lastActivity;
    this.timer = setInterval(() => this.check(), idleCheckMs(minutes));
  },
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  },
  async check() {
    if (Date.now() - this.lastActivity >= this.minutes * 60_000) {
      this.stop();
      // La capa de datos decide: si para ella la sesión sigue abierta, se sigue.
      try {
        showFor(await call('session.status'), { expired: true });
      } catch (error) {
        showError(error);
      }
      return;
    }
    if (this.lastActivity > this.lastTouch) {
      this.lastTouch = Date.now();
      call('session.touch').catch(() => {});
    }
  },
};

for (const type of ['keydown', 'pointerdown', 'wheel']) {
  document.addEventListener(type, () => (idle.lastActivity = Date.now()), { capture: true, passive: true });
}

const navLink = (item) => h('a', { href: item.href, dataset: { nav: item.key } }, icon(item.icon), h('span', {}, item.label));

function openChangePassword() {
  const fields = changePasswordFields().map((f) => ({ ...f, ui: field({ label: f.label, control: f.input, hint: f.hint }) }));
  openModal({
    title: 'Cambiar la clave',
    size: 'md',
    body: h(
      'div',
      { class: 'stack' },
      fields.map((f) => f.ui.el),
    ),
    submitLabel: 'Guardar clave',
    onSubmit: async () => {
      const values = Object.fromEntries(fields.map((f) => [f.name, f.input.value]));
      let invalid = null;
      for (const f of fields) {
        const problem = f.check(values[f.name], values);
        f.ui.setError(problem);
        if (problem && !invalid) invalid = f;
      }
      if (invalid) {
        invalid.input.focus();
        return false;
      }
      try {
        await call('session.changePassword', { currentPassword: values.currentPassword, newPassword: values.newPassword });
      } catch (error) {
        const target = error instanceof ApiError && fields.find((f) => f.name === error.field);
        if (!target) throw error;
        target.ui.setError(error.message);
        target.input.focus();
        return false;
      }
      toast('Clave cambiada.');
      return true;
    },
  });
}

async function logout() {
  try {
    await call('session.logout');
  } catch (error) {
    reportError(error);
  }
  resumeHash = '#/inicio';
  showFor({ user: null });
}

function renderShell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const sidebar = h(
    'div',
    { class: 'sidebar' },
    h('div', { class: 'sidebar-brand' }, h('a', { href: '#/inicio', class: 'brand-link' }, brandMark())),
    h('nav', { class: 'nav', 'aria-label': 'Secciones' }, NAV.filter(allowed).map(navLink)),
    h('nav', { class: 'nav nav-foot', 'aria-label': 'Ayuda' }, FOOT_NAV.map(navLink)),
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
      withTooltip(
        h('button', { type: 'button', class: 'btn', onclick: openScreenHelp }, icon('help'), 'Ayuda'),
        'Ayuda de esta pantalla (F1)',
      ),
      h(
        'button',
        { type: 'button', class: 'btn theme-toggle', 'aria-pressed': String(effectiveTheme() === 'dark'), onclick: toggleTheme },
        icon('moon'),
        'Modo oscuro',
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
  // Al cambiar de pantalla el foco pasa al contenido nuevo, para el teclado y el lector de pantalla.
  if (focus) main.focus({ preventScroll: true });
}

const EXPIRED_MESSAGE = 'La sesión se cerró por falta de uso. Lo guardado no se perdió. Iniciar sesión de nuevo para seguir.';

// Sin sesión: la pantalla de entrada, o su página de ayuda. Nada más se puede abrir.
function renderSignedOut(message = '') {
  if (location.hash === LOGIN_HELP_HASH) {
    main = h('main', { id: 'main', class: 'signed-out', tabindex: '-1' });
    app.replaceChildren(main);
    renderHelpPage(main, { key: 'iniciar-sesion', backHref: LOGIN_HASH });
    main.focus({ preventScroll: true });
    return;
  }
  if (location.hash !== LOGIN_HASH) history.replaceState(null, '', LOGIN_HASH);
  renderLogin(app, { message, helpHref: LOGIN_HELP_HASH, onDone: (status) => showFor(status) });
}

// Pantalla que corresponde al estado de la sesión que devolvió la capa de datos.
function showFor(status, { expired = false, message = '' } = {}) {
  closeOpenModal();
  const previous = user;
  user = status.user;
  if (!user) {
    idle.stop();
    if (previous && location.hash !== LOGIN_HASH && !location.hash.startsWith('#/ayuda/iniciar')) resumeHash = location.hash;
    renderSignedOut(expired ? EXPIRED_MESSAGE : message);
    return;
  }
  idle.start(status.idleMinutes);
  if (user.mustChangePassword) {
    renderRequiredPasswordChange(app, { user, onDone: (next) => showFor(next), onLogout: logout });
    return;
  }
  renderShell();
  if (!previous) history.replaceState(null, '', resumeHash);
  route({ focus: true });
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
darkQuery.addEventListener('change', applyTheme);
window.addEventListener('hashchange', () => {
  if (user && !user.mustChangePassword) route({ focus: true });
  else if (!user) renderSignedOut();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'F1') return;
  event.preventDefault();
  openScreenHelp();
});
await start();
