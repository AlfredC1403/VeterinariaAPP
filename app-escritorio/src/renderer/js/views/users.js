import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { formFields } from '../ui/form.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { formatTime } from '../shared/format.js';
import { listMemory } from '../shared/pagination.js';
import { passwordProblem } from '../shared/passwords.js';
import { can, ROLE_LABELS } from '../shared/permissions.js';

const LIST_KEY = 'usuarios';
const STATUS_OPTIONS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Desactivados' },
  { value: 'all', label: 'Todos' },
];
const ROLE_OPTIONS = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));
const SEARCH_DELAY_MS = 250;

const required = (message) => (value) => (String(value ?? '').trim() ? '' : message);

function statusText(user) {
  if (!user.active) return 'Desactivado';
  if (user.lockedUntil) return `Bloqueado hasta las ${formatTime(user.lockedUntil)}`;
  if (user.mustChangePassword) return 'Activo, falta elegir su clave';
  return 'Activo';
}

function passwordDefs(label) {
  return [
    {
      name: 'password',
      label,
      input: h('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxlength: 128 }),
      hint: 'Al menos 8 caracteres. La persona elige una propia al entrar.',
      check: (v) => passwordProblem(v),
    },
    {
      name: 'repeat',
      label: 'Repetir la clave',
      input: h('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxlength: 128 }),
      check: (v, all) => (v === all.password ? '' : 'Las dos claves no coinciden. Escribirlas de nuevo.'),
    },
  ];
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

// Modal con campos: valida en la pantalla, y lo que rechaza la capa de datos aparece junto al campo (RD-22, RD-32).
function openForm({ title, size, defs, submitLabel, intro, send, done }) {
  const fields = formFields(defs);
  openModal({
    title,
    size,
    submitLabel,
    body: h('div', { class: 'stack' }, intro ? h('p', {}, intro) : null, fields.els),
    onSubmit: async () => {
      if (!fields.validate()) return false;
      try {
        await send(fields.values());
      } catch (error) {
        if (fields.showError(error)) return false;
        throw error;
      }
      done();
      return true;
    },
  });
}

export function renderUsers(main, { user: current }) {
  const manage = can(current, 'users.manage');
  let state = listMemory.restore(LIST_KEY);
  const status = state.filters.status ?? 'active';
  const search = h('input', {
    class: 'input',
    type: 'search',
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
      h('button', { type: 'button', class: `btn btn-small${extra}`, 'aria-label': `${label}: ${user.fullName}`, onclick }, label);
    return h(
      'div',
      { class: 'row-actions' },
      button('Cambiar datos', () => editUser(user)),
      button('Restablecer clave', () => resetUser(user)),
      // El propio usuario no se desactiva; la capa de datos también lo rechaza.
      user.id === current.id
        ? null
        : user.active
          ? button('Desactivar', () => toggleActive(user, false), ' btn-danger')
          : button('Activar', () => toggleActive(user, true)),
    );
  }

  function draw(data) {
    if (data.total === 0) {
      const filtered = state.search || state.filters.status !== 'active';
      results.replaceChildren(
        emptyState({
          message: filtered
            ? 'Ningún usuario coincide con la búsqueda. Probar con otra palabra o mostrar Todos.'
            : 'No hay usuarios activos.',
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
        h('td', {}, u.fullName, u.id === current.id ? h('span', { class: 'muted small' }, ' (este usuario)') : null),
        h('td', {}, u.username),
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
              ['Nombre', 'Usuario', 'Puesto', 'Estado', manage ? 'Acciones' : null]
                .filter(Boolean)
                .map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  function clearFilters() {
    search.value = '';
    statusSelect.setValue('active');
    reload({ page: 1 });
  }

  function newUser() {
    openForm({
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
    openForm({
      title: 'Cambiar datos del usuario',
      size: 'md',
      submitLabel: 'Guardar',
      defs: dataDefs(user),
      send: (v) => call('users.update', { id: user.id, ...v }),
      done: () => {
        toast('Datos guardados.');
        reload();
      },
    });
  }

  function resetUser(user) {
    openForm({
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

  async function toggleActive(user, active) {
    if (!active) {
      const ok = await confirmDialog({
        title: 'Desactivar usuario',
        message: `${user.fullName} ya no podrá entrar. Lo que registró se conserva y se puede volver a activar.`,
        confirmLabel: 'Desactivar',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await call('users.setActive', { id: user.id, active });
      toast(active ? 'Usuario activado.' : 'Usuario desactivado.');
      reload();
    } catch (error) {
      showError(error);
    }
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
