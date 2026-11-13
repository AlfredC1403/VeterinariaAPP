// Pantallas del administrador: usuarios de la sucursal y configuración (días de alerta, mínimo, fondo fijo, ticket).
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createSelect } from '../../../../inventario-temporal/public/js/ui/select.js';
import { field, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { centsToPlain, parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { parseQuantity } from '../../../../inventario-temporal/public/js/shared/quantity.js';
import { branchUsers, settings, users } from '../data.js';
import { listState, store } from '../store.js';
import { emptyState, pageHead, pagedTable } from '../ui.js';

const ROLE_OPTIONS = [
  { value: 'cajero', label: 'Cajero' },
  { value: 'administrador', label: 'Administrador' },
];
const MIN_PASSWORD = 8;

function passwordError(value) {
  if (!value) return 'Ingresar la contraseña temporal.';
  if (value.length < MIN_PASSWORD) return `La contraseña tiene que tener al menos ${MIN_PASSWORD} caracteres.`;
  return '';
}

function userModal(refresh) {
  const name = textInput({ maxlength: 80 });
  const username = textInput({ maxlength: 30, autocomplete: 'off' });
  const role = createSelect({ ariaLabel: 'Puesto', options: ROLE_OPTIONS, value: 'cajero' });
  const password = textInput({ type: 'password', autocomplete: 'new-password' });
  const f = {
    name: field({ label: 'Nombre', control: name }),
    username: field({ label: 'Usuario', control: username, hint: 'Con este nombre inicia sesión.' }),
    role: field({ label: 'Puesto', control: role }),
    password: field({ label: 'Contraseña temporal', control: password, hint: 'Se cambia en el primer inicio de sesión.' }),
  };
  openModal({
    title: 'Usuario nuevo',
    size: 'md',
    body: h('div', { class: 'stack' }, f.name.el, f.username.el, f.role.el, f.password.el),
    submitLabel: 'Crear usuario',
    onSubmit: () => {
      let ok = true;
      Object.values(f).forEach((x) => x.setError(''));
      const login = username.value.trim().toLowerCase();
      if (!name.value.trim()) (f.name.setError('Ingresar el nombre.'), (ok = false));
      if (!login) (f.username.setError('Ingresar el usuario.'), (ok = false));
      else if (!/^[a-z0-9._-]+$/.test(login))
        (f.username.setError('Usar solo letras sin tilde, números, punto, guion o guion bajo.'), (ok = false));
      else if (branchUsers.some((u) => u.username === login)) (f.username.setError('Ya hay un usuario con ese nombre.'), (ok = false));
      const pe = passwordError(password.value);
      if (pe) (f.password.setError(pe), (ok = false));
      if (!ok) return false;
      branchUsers.push({ username: login, name: name.value.trim(), role: role.value, active: true });
      toast('Usuario creado');
      setTimeout(refresh);
    },
  });
}

function resetPasswordModal(user) {
  const password = textInput({ type: 'password', autocomplete: 'new-password' });
  const f = field({ label: 'Contraseña temporal', control: password, hint: 'Se cambia en el próximo inicio de sesión.' });
  openModal({
    title: `Restablecer la contraseña de ${user.name}`,
    size: 'sm',
    body: h('div', { class: 'stack' }, f.el),
    submitLabel: 'Restablecer contraseña',
    onSubmit: () => {
      const pe = passwordError(password.value);
      f.setError(pe);
      if (pe) return false;
      toast('Contraseña restablecida');
    },
  });
}

function toggleUserModal(user, refresh) {
  const deactivating = user.active;
  openModal({
    title: deactivating ? `Desactivar a ${user.name}` : `Activar a ${user.name}`,
    size: 'sm',
    danger: deactivating,
    body: h(
      'p',
      {},
      deactivating
        ? 'Ya no puede iniciar sesión. Sus ventas y movimientos se conservan con su nombre.'
        : 'Puede volver a iniciar sesión con su contraseña.',
    ),
    submitLabel: deactivating ? 'Desactivar usuario' : 'Activar usuario',
    onSubmit: () => {
      user.active = !deactivating;
      toast(deactivating ? 'Usuario desactivado' : 'Usuario activado');
      setTimeout(refresh);
    },
  });
}

function adminOnly(container, title) {
  container.replaceChildren(
    pageHead(title),
    h(
      'section',
      { class: 'panel' },
      emptyState('Solo el administrador de la sucursal entra aquí.', h('a', { href: '#/inicio', class: 'btn' }, 'Ir a inicio')),
    ),
  );
}

export function renderUsers(container, { refresh }) {
  if (store.role !== 'administrador') return adminOnly(container, 'Usuarios');
  const me = users[store.role];
  container.replaceChildren(
    pageHead(
      'Usuarios',
      'Quién puede entrar en esta computadora.',
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => userModal(refresh) }, 'Usuario nuevo'),
    ),
    h(
      'section',
      { class: 'panel' },
      pagedTable({
        state: listState('usuarios'),
        caption: 'Usuarios de la sucursal',
        rows: branchUsers,
        empty: emptyState('Todavía no hay usuarios.'),
        columns: [
          { label: 'Nombre', render: (u) => h('span', { class: 'cell-title' }, u.name) },
          { label: 'Usuario', render: (u) => u.username },
          { label: 'Puesto', render: (u) => ROLE_OPTIONS.find((r) => r.value === u.role).label },
          {
            label: 'Estado',
            render: (u) =>
              u.active ? h('span', { class: 'chip chip-green' }, 'Activo') : h('span', { class: 'chip chip-neutral' }, 'Desactivado'),
          },
          {
            label: 'Acciones',
            render: (u) =>
              h(
                'div',
                { class: 'cell-actions' },
                h(
                  'button',
                  { type: 'button', class: 'btn btn-small', onclick: () => resetPasswordModal(u) },
                  'Restablecer contraseña',
                  h('span', { class: 'visually-hidden' }, ` de ${u.name}`),
                ),
                u.name === me
                  ? null
                  : h(
                      'button',
                      { type: 'button', class: 'btn btn-small', onclick: () => toggleUserModal(u, refresh) },
                      u.active ? 'Desactivar' : 'Activar',
                      h('span', { class: 'visually-hidden' }, ` a ${u.name}`),
                    ),
              ),
          },
        ],
      }),
    ),
  );
}

export function renderSettings(container, { refresh }) {
  if (store.role !== 'administrador') return adminOnly(container, 'Configuración');
  const yellow = textInput({ value: String(settings.yellowDays), inputmode: 'numeric' });
  const red = textInput({ value: String(settings.redDays), inputmode: 'numeric' });
  const min = textInput({ value: formatQuantity(settings.minQty), inputmode: 'decimal' });
  const fund = textInput({ value: centsToPlain(settings.cashFund), inputmode: 'decimal' });
  const width = createSelect({
    ariaLabel: 'Ancho del ticket',
    options: [
      { value: '80', label: '80 mm' },
      { value: '58', label: '58 mm' },
    ],
    value: String(settings.ticketWidth),
  });
  const f = {
    yellow: field({ label: 'Aviso amarillo, días antes de vencer', control: yellow }),
    red: field({ label: 'Aviso rojo, días antes de vencer', control: red }),
    min: field({ label: 'Por acabarse con esta cantidad o menos', control: min, hint: 'Un solo mínimo para todos los productos.' }),
    fund: field({ label: 'Fondo fijo de la caja', control: fund }),
    width: field({ label: 'Ancho del ticket', control: width, hint: 'El de la impresora térmica.' }),
  };
  const days = (input, fieldRef) => {
    const v = input.value.trim();
    if (!/^\d+$/.test(v) || Number(v) === 0) {
      fieldRef.setError('Ingresar un número entero de días, mayor que 0.');
      return null;
    }
    return Number(v);
  };
  const save = h('button', { type: 'button', class: 'btn btn-primary' }, 'Guardar configuración');
  save.addEventListener('click', () => {
    Object.values(f).forEach((x) => x.setError(''));
    const y = days(yellow, f.yellow);
    const r = days(red, f.red);
    let ok = y !== null && r !== null;
    if (ok && r >= y) (f.red.setError('El aviso rojo tiene que ser de menos días que el amarillo.'), (ok = false));
    const m = parseQuantity(min.value, { allowZero: true });
    if (!m.ok) (f.min.setError(m.error), (ok = false));
    const c = parseMoney(fund.value);
    if (!c.ok) (f.fund.setError(c.error), (ok = false));
    if (!ok) return;
    Object.assign(settings, { yellowDays: y, redDays: r, minQty: m.value, cashFund: c.value, ticketWidth: Number(width.value) });
    toast('Configuración guardada');
    refresh();
  });
  container.replaceChildren(
    pageHead('Configuración', 'Se aplica solo a esta sucursal. Cada cambio queda en la auditoría.'),
    h(
      'section',
      { class: 'panel stack form-narrow' },
      h('h2', {}, 'Alertas'),
      h('div', { class: 'form-grid form-grid-3' }, f.yellow.el, f.red.el, f.min.el),
      h('h2', {}, 'Caja y ticket'),
      h('div', { class: 'form-grid' }, f.fund.el, f.width.el),
      h('div', { class: 'actions-row actions-end' }, save),
    ),
  );
}
