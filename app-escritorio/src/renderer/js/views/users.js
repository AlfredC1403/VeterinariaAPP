import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { createListScreen } from '../ui/list-screen.js';
import { keepRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { toast } from '../ui/toast.js';
import { openFormModal, passwordPairDefs, required } from '../ui/form.js';
import { call } from '../api.js';
import { formatTime } from '../shared/format.js';
import { can, ROLE_LABELS } from '../shared/permissions.js';

const LIST_KEY = 'usuarios';
const ROLE_OPTIONS = Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label }));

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
  // Recibe el foco cuando la fila del botón usado ya no está en la página.
  const title = h('h1', { tabindex: '-1' }, 'Usuarios');
  const list = createListScreen({
    listKey: LIST_KEY,
    api: 'users.list',
    loadingText: 'Cargando usuarios...',
    search: { maxlength: 80, 'aria-label': 'Buscar por nombre o usuario', placeholder: 'Nombre o usuario' },
    table,
    empty: emptyContent,
    focusFallback: title,
  });
  const reload = list.reload;

  function actionsFor(user) {
    // La propia clave se cambia con la clave actual y el propio usuario no se desactiva; la capa de datos también lo rechaza.
    const own = user.id === current.id;
    return rowActions(user.id, [
      rowButton('Cambiar datos', user.fullName, (el) => editUser(user, el)),
      own ? null : rowButton('Restablecer clave', user.fullName, (el) => resetUser(user, el)),
      own
        ? null
        : user.active
          ? rowButton('Desactivar', user.fullName, (el) => toggleActive(user, el), { danger: true })
          : rowButton('Activar', user.fullName, (el) => toggleActive(user, el)),
    ]);
  }

  function table(data) {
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
    return h(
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
    );
  }

  function emptyContent({ filtered, search, status, clear }) {
    let message;
    if (search) {
      message =
        status === 'all'
          ? 'Ningún usuario coincide con la búsqueda. Probar con otra palabra.'
          : 'Ningún usuario coincide con la búsqueda. Probar con otra palabra o mostrar Todos.';
    } else message = status === 'inactive' ? 'No hay usuarios desactivados.' : 'No hay usuarios activos.';
    return { message, action: filtered ? clear : manage ? { label: 'Nuevo usuario', onClick: newUser } : null };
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

  function editUser(user, button) {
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
        else {
          keepRowFocus(button);
          reload();
        }
      },
    });
  }

  function resetUser(user, button) {
    openFormModal({
      title: 'Restablecer clave',
      size: 'sm',
      submitLabel: 'Restablecer',
      intro: `${user.fullName} entra con esta clave y luego elige una propia. Si estaba bloqueado, queda desbloqueado.`,
      defs: passwordDefs('Clave nueva'),
      send: (v) => call('users.resetPassword', { id: user.id, password: v.password }),
      done: () => {
        toast('Clave restablecida.');
        keepRowFocus(button);
        reload();
      },
    });
  }

  function toggleActive(user, button) {
    runRowAction(button, {
      confirm: user.active
        ? {
            title: 'Desactivar usuario',
            message: `${user.fullName} ya no podrá entrar. Lo que registró se conserva y se puede volver a activar.`,
            confirmLabel: 'Desactivar',
            danger: true,
          }
        : null,
      action: () => call('users.setActive', { id: user.id, active: !user.active }),
      done: () => {
        toast(user.active ? 'Usuario desactivado.' : 'Usuario activado.');
        reload();
      },
    });
  }

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      title,
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newUser }, 'Nuevo usuario') : null,
    ),
    list.filtersEl,
    list.results,
  );
  reload();
}
