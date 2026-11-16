import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { confirmDialog } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { openFormModal, passwordPairDefs, required } from '../ui/form.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { formatTime } from '../shared/format.js';
import { listMemory } from '../shared/pagination.js';
import { can, ROLE_LABELS } from '../shared/permissions.js';

const LIST_KEY = 'usuarios';
const STATUS_OPTIONS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Desactivados' },
  { value: 'all', label: 'Todos' },
];
const ROLE_OPTIONS = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));
const SEARCH_DELAY_MS = 250;

function statusText(user) {
  if (!user.active) return 'Desactivado';
  if (user.lockedUntil) return `Bloqueado hasta las ${formatTime(user.lockedUntil)}`;
  if (user.mustChangePassword) return 'Falta elegir su clave';
  return 'Activo';
}

function passwordDefs(label) {
  return passwordPairDefs({
    name: 'password',
    label,
    repeatName: 'repeat',
    repeatLabel: 'Repetir la clave',
    hint: 'Al menos 8 caracteres. La persona elige una propia al entrar.',
  });
}

// Lo mismo que hace la capa de datos con los espacios y las mayúsculas, para saber si algo cambió.
function unchanged(user, values) {
  return (
    values.fullName.trim().replace(/\s+/g, ' ') === user.fullName &&
    values.username.trim().toLowerCase() === user.username &&
    values.role === user.role
  );
}

function dataDefs(user = null) {
  const role = createSelect({ ariaLabel: 'Puesto', options: ROLE_OPTIONS, value: user?.role ?? null });
  return [
    {
      name: 'fullName',
      label: 'Nombre de la persona',
      input: h('input', { class: 'input', maxlength: 80, value: user?.fullName ?? '' }),
      check: required('Ingresar el nombre de la persona.'),
    },
    {
      name: 'username',
      label: 'Usuario',
      input: h('input', { class: 'input', maxlength: 40, spellcheck: 'false', autocomplete: 'off', value: user?.username ?? '' }),
      hint: 'Con este nombre entra. De 3 a 40 letras sin tilde, números, puntos o guiones.',
      check: required('Ingresar el usuario.'),
    },
    { name: 'role', label: 'Puesto', control: role, check: (v) => (v ? '' : 'Seleccionar el puesto.') },
  ];
}

// onOwnDataChanged: al cambiar los datos propios, el menú con el nombre se vuelve a dibujar.
export function renderUsers(main, { user: current, onOwnDataChanged }) {
  const manage = can(current, 'users.manage');
  let state = listMemory.restore(LIST_KEY);
  const status = state.filters.status ?? 'active';
  const search = h('input', {
    class: 'input',
    type: 'text',
    maxlength: 80,
    value: state.search,
    'aria-label': 'Buscar por nombre o usuario',
    placeholder: 'Nombre o usuario',
  });
  const statusSelect = createSelect({ ariaLabel: 'Mostrar', options: STATUS_OPTIONS, value: status, onChange: () => reload({ page: 1 }) });
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });
  let token = 0;
  let timer = null;

  function save(patch = {}) {
    state = { ...state, ...patch, search: search.value, filters: { status: statusSelect.value } };
    listMemory.save(LIST_KEY, state);
  }

  async function reload(patch = {}) {
    // Esta carga ya lleva lo escrito en la búsqueda; la pendiente volvería a la página 1.
    clearTimeout(timer);
    save(patch);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState('Cargando usuarios...'));
    try {
      const data = await call('users.list', {
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        status: state.filters.status,
      });
      if (mine !== token) return;
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  function actionsFor(user) {
    // Botones en la fila y no un menú: un desplegable dentro de la tabla, que se desplaza, quedaría cortado.
    const button = (label, onclick, extra = '') =>
      h(
        'button',
        {
          type: 'button',
          class: `btn btn-small${extra}`,
          'aria-label': `${label}: ${user.fullName}`,
          onclick: (e) => onclick(e.currentTarget),
        },
        label,
      );
    // La propia clave se cambia con la clave actual y el propio usuario no se desactiva; la capa de datos también lo rechaza.
    const own = user.id === current.id;
    return h(
      'div',
      { class: 'row-actions' },
      button('Cambiar datos', () => editUser(user)),
      own ? null : button('Restablecer clave', () => resetUser(user)),
      own
        ? null
        : user.active
          ? button('Desactivar', (el) => toggleActive(user, false, el), ' btn-danger')
          : button('Activar', (el) => toggleActive(user, true, el)),
    );
  }

  function draw(data) {
    if (data.total === 0) {
      const filtered = state.search || state.filters.status !== 'active';
      results.replaceChildren(
        emptyState({
          message: emptyMessage(),
          action: filtered
            ? { label: 'Quitar filtros', onClick: clearFilters }
            : manage
              ? { label: 'Nuevo usuario', onClick: newUser }
              : null,
        }),
      );
      return;
    }
    const rows = data.rows.map((u) =>
      h(
        'tr',
        {},
        // Usuario debajo del nombre: una columna menos deja las acciones en una línea.
        h(
          'td',
          {},
          h('div', {}, u.fullName, u.id === current.id ? [' ', h('span', { class: 'muted small nowrap' }, '(este usuario)')] : null),
          h('div', { class: 'muted small user-login' }, u.username),
        ),
        h('td', {}, ROLE_LABELS[u.role]),
        h('td', {}, statusText(u)),
        manage ? h('td', {}, actionsFor(u)) : null,
      ),
    );
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Usuarios de la sucursal'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Nombre y usuario', 'Puesto', 'Estado', manage ? 'Acciones' : null].filter(Boolean).map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  function emptyMessage() {
    const status = state.filters.status;
    if (state.search) {
      return status === 'all'
        ? 'Ningún usuario coincide con la búsqueda. Probar con otra palabra.'
        : 'Ningún usuario coincide con la búsqueda. Probar con otra palabra o mostrar Todos.';
    }
    return status === 'inactive' ? 'No hay usuarios desactivados.' : 'No hay usuarios activos.';
  }

  function clearFilters() {
    search.value = '';
    statusSelect.setValue('active');
    reload({ page: 1 });
  }

  function newUser() {
    openFormModal({
      title: 'Nuevo usuario',
      size: 'md',
      submitLabel: 'Crear usuario',
      defs: [...dataDefs(), ...passwordDefs('Clave inicial')],
      send: (v) => call('users.create', { fullName: v.fullName, username: v.username, role: v.role, password: v.password }),
      done: () => {
        toast('Usuario creado.');
        reload();
      },
    });
  }

  function editUser(user) {
    openFormModal({
      title: 'Cambiar datos del usuario',
      size: 'md',
      submitLabel: 'Guardar',
      defs: dataDefs(user),
      // Sin cambios, Guardar solo cierra: no hay nada que guardar ni que auditar.
      send: (v) => (unchanged(user, v) ? null : call('users.update', { id: user.id, ...v })),
      done: (saved) => {
        if (!saved) return;
        toast('Datos guardados.');
        if (saved.id === current.id) onOwnDataChanged();
        else reload();
      },
    });
  }

  function resetUser(user) {
    openFormModal({
      title: 'Restablecer clave',
      size: 'sm',
      submitLabel: 'Restablecer',
      intro: `${user.fullName} entra con esta clave y luego elige una propia. Si estaba bloqueado, queda desbloqueado.`,
      defs: passwordDefs('Clave nueva'),
      send: (v) => call('users.resetPassword', { id: user.id, password: v.password }),
      done: () => {
        toast('Clave restablecida.');
        reload();
      },
    });
  }

  async function toggleActive(user, active, button) {
    // Un doble clic manda un solo pedido (RD-30): tras guardar, el botón sigue inactivo hasta redibujar la lista.
    if (button.getAttribute('aria-disabled')) return;
    button.setAttribute('aria-disabled', 'true');
    if (!(await setActive(user, active))) button.removeAttribute('aria-disabled');
  }

  async function setActive(user, active) {
    if (!active) {
      const ok = await confirmDialog({
        title: 'Desactivar usuario',
        message: `${user.fullName} ya no podrá entrar. Lo que registró se conserva y se puede volver a activar.`,
        confirmLabel: 'Desactivar',
        danger: true,
      });
      if (!ok) return false;
    }
    try {
      await call('users.setActive', { id: user.id, active });
    } catch (error) {
      showError(error);
      return false;
    }
    toast(active ? 'Usuario activado.' : 'Usuario desactivado.');
    reload();
    return true;
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => reload({ page: 1 }), SEARCH_DELAY_MS);
  });

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, 'Usuarios'),
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newUser }, 'Nuevo usuario') : null,
    ),
    h('div', { class: 'filters' }, search, statusSelect.el),
    results,
  );
  reload();
}
