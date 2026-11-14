import { api } from '../api.js';
import { append, clear, h } from '../ui/dom.js';
import { applyFieldErrors, field, showServerError, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { can, loadListState, saveListState, session, setMe } from '../state.js';
import { dataTable, dateTime, pageHead } from './common.js';
import { describeAuditValue } from '../shared/audit-format.js';
import { DEFAULT_PAGE_SIZE, ROLE_LABELS } from '../shared/constants.js';
import { formatCount, formatQuantity } from '../shared/format.js';
import { parseQuantity } from '../shared/quantity.js';

const TABS = [
  { key: 'usuarios', label: 'Usuarios', permission: 'users.manage' },
  { key: 'sucursales', label: 'Sucursales', permission: 'settings.manage' },
  { key: 'ajustes', label: 'Alertas', permission: 'settings.manage' },
  { key: 'catalogos', label: 'Categorías y unidades', permission: 'catalog.manage' },
  { key: 'auditoria', label: 'Auditoría', permission: 'audit.view' },
];

// Lista paginada genérica para las pestañas de administración.
function pagedList({ key, path, columns, emptyText }) {
  const state = loadListState(key, { page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const el = h('div', {});
  // Solo se dibuja la respuesta de la última carga: una más lenta de un filtro anterior se descarta.
  let loadToken = 0;
  async function load() {
    el.replaceChildren(loadingState());
    const token = ++loadToken;
    let data;
    try {
      data = await api(path, { query: { page: state.page, pageSize: state.pageSize } });
    } catch (error) {
      if (token !== loadToken) return;
      el.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    if (data.total === 0) return el.replaceChildren(emptyState(emptyText));
    if (state.page > data.pages) {
      state.page = data.pages;
      saveListState(key, state);
      return load();
    }
    el.replaceChildren(
      dataTable({ rows: data.items, columns }),
      pagination({
        ...data,
        onChange: (changes) => {
          Object.assign(state, changes);
          saveListState(key, state);
          load();
        },
      }),
    );
  }
  return { el, load };
}

// La sucursal desactivada de un cajero se muestra para poder editarlo o desactivarlo.
function branchOptions(user) {
  const options = session.me.branches.map((b) => ({ value: b.id, label: b.name }));
  if (user?.branchId && !options.some((o) => o.value === user.branchId)) {
    options.push({ value: user.branchId, label: `${user.branchName} (desactivada)` });
  }
  return options;
}

// La casilla ya tiene su texto; field() le pondría otra etiqueta encima.
function checkboxField(checkbox, hint) {
  const error = h('p', { class: 'field-error', 'aria-live': 'polite' });
  return {
    el: h('div', { class: 'span-2' }, checkbox.el, h('p', { class: 'field-hint' }, hint), error),
    setError(message) {
      error.textContent = message ?? '';
    },
  };
}

function openUserModal({ user = null, onDone }) {
  const editing = Boolean(user);
  const fullName = textInput({ value: user?.fullName, maxlength: 120 });
  const username = textInput({ value: user?.username, maxlength: 40, autocomplete: 'off' });
  const role = createSelect({
    options: Object.entries(ROLE_LABELS).map(([value, label]) => ({ value, label })),
    value: user?.role ?? 'cashier',
    onChange: (value) => {
      fields.branchId.el.hidden = value !== 'cashier';
    },
  });
  const branch = createSelect({ options: branchOptions(user), value: user?.branchId ?? null });
  const password = editing ? null : textInput({ type: 'password', maxlength: 128, autocomplete: 'new-password' });
  const active = editing ? createCheckbox({ label: 'Usuario activo', checked: user.active }) : null;
  const fields = {
    fullName: field({ label: 'Nombre de la persona', control: fullName, span2: true }),
    username: field({ label: 'Usuario para entrar', control: username, hint: 'Letras sin tilde, números, punto o guion.' }),
    role: field({
      label: 'Rol',
      control: role,
      hint: 'Cajero: registra y ajusta en su sucursal. Administrador: registra y ajusta en todas las sucursales, ve los reportes y agrega categorías y unidades. Superadmin: además administra usuarios y sucursales, y ve la auditoría.',
    }),
    branchId: field({ label: 'Sucursal', control: branch }),
  };
  if (password) fields.password = field({ label: 'Contraseña', control: password, hint: 'Mínimo 8 caracteres.' });
  if (active) fields.active = checkboxField(active, 'Un usuario inactivo no puede entrar; su historial se conserva.');
  fields.branchId.el.hidden = (user?.role ?? 'cashier') !== 'cashier';
  openModal({
    title: editing ? `Editar usuario: ${user.fullName}` : 'Nuevo usuario',
    size: 'md',
    submitLabel: editing ? 'Guardar cambios' : 'Crear usuario',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
    ),
    onSubmit: async (modal) => {
      const body = {
        fullName: fullName.value,
        username: username.value,
        role: role.value,
        branchId: branch.value,
        password: password?.value,
        active: active ? active.checked : true,
      };
      const errors = {};
      if (!fullName.value.trim()) errors.fullName = 'Ingresar el nombre de la persona.';
      if (role.value === 'cashier' && !branch.value) errors.branchId = 'Seleccionar la sucursal del cajero.';
      if (password && password.value.length < 8) errors.password = 'La contraseña necesita al menos 8 caracteres.';
      if (applyFieldErrors(fields, errors)) return false;
      try {
        if (editing) await api(`/api/users/${user.id}`, { method: 'PUT', body });
        else await api('/api/users', { method: 'POST', body });
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast(editing ? 'Usuario actualizado.' : `Usuario creado: ${username.value.trim().toLowerCase()}.`);
      onDone();
    },
  });
}

function openPasswordModal({ user, onDone }) {
  const password = textInput({ type: 'password', maxlength: 128, autocomplete: 'new-password' });
  const fields = {
    password: field({
      label: 'Contraseña nueva',
      control: password,
      hint: 'Mínimo 8 caracteres. Las sesiones abiertas de este usuario se cierran.',
    }),
  };
  openModal({
    title: `Cambiar contraseña: ${user.fullName}`,
    size: 'sm',
    submitLabel: 'Guardar contraseña',
    body: fields.password.el,
    onSubmit: async (modal) => {
      if (password.value.length < 8) {
        applyFieldErrors(fields, { password: 'La contraseña necesita al menos 8 caracteres.' });
        return false;
      }
      try {
        await api(`/api/users/${user.id}/password`, { method: 'POST', body: { password: password.value } });
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast('Contraseña cambiada. El usuario ya puede entrar con la nueva.');
      onDone?.();
    },
  });
}

function usersTab() {
  const list = pagedList({
    key: 'admin-users',
    path: '/api/users',
    emptyText: 'No hay usuarios.',
    columns: [
      { label: 'Nombre', className: 'cell-wrap', render: (u) => h('span', { class: 'cell-title' }, u.fullName) },
      { label: 'Usuario', render: (u) => u.username },
      { label: 'Rol', render: (u) => ROLE_LABELS[u.role] },
      { label: 'Sucursal', className: 'cell-wrap', render: (u) => u.branchName ?? 'Todas' },
      {
        label: 'Estado',
        className: 'cell-wrap',
        render: (u) =>
          h(
            'span',
            { class: `chip ${!u.active ? 'chip-neutral' : u.blocked || u.locked ? 'chip-red' : 'chip-green'}` },
            !u.active ? 'Inactivo' : u.blocked ? 'Bloqueado en todos los equipos' : u.locked ? 'Bloqueado' : 'Activo',
          ),
      },
      {
        label: 'Acciones',
        render: (u) =>
          h(
            'div',
            { class: 'cell-actions' },
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => openUserModal({ user: u, onDone: list.load }) }, 'Editar'),
            h(
              'button',
              { type: 'button', class: 'btn btn-small', onclick: () => openPasswordModal({ user: u, onDone: list.load }) },
              'Contraseña',
            ),
          ),
      },
    ],
  });
  return {
    actions: [
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openUserModal({ onDone: list.load }) }, 'Nuevo usuario'),
    ],
    el: list.el,
    load: list.load,
  };
}

async function refreshMe() {
  setMe(await api('/api/auth/me'));
}

function openBranchModal({ branch = null, onDone }) {
  const name = textInput({ value: branch?.name, maxlength: 60 });
  const active = branch ? createCheckbox({ label: 'Sucursal activa', checked: branch.active }) : null;
  const fields = { name: field({ label: 'Nombre de la sucursal', control: name }) };
  openModal({
    title: branch ? `Editar sucursal: ${branch.name}` : 'Nueva sucursal',
    size: 'sm',
    submitLabel: branch ? 'Guardar cambios' : 'Crear sucursal',
    body: h('div', { class: 'stack' }, fields.name.el, active?.el),
    onSubmit: async (modal) => {
      if (!name.value.trim()) {
        applyFieldErrors(fields, { name: 'Ingresar el nombre de la sucursal.' });
        return false;
      }
      try {
        const body = { name: name.value, active: active ? active.checked : true };
        if (branch) await api(`/api/branches/${branch.id}`, { method: 'PUT', body });
        else await api('/api/branches', { method: 'POST', body });
        await refreshMe();
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast(branch ? 'Sucursal actualizada.' : 'Sucursal creada.');
      onDone();
    },
  });
}

function branchesTab() {
  const list = pagedList({
    key: 'admin-branches',
    path: '/api/branches',
    emptyText: 'Todavía no hay sucursales. Crear la primera para poder registrar inventario.',
    columns: [
      { label: 'Sucursal', className: 'cell-wrap', render: (b) => h('span', { class: 'cell-title' }, b.name) },
      {
        label: 'Estado',
        render: (b) => h('span', { class: `chip ${b.active ? 'chip-green' : 'chip-neutral'}` }, b.active ? 'Activa' : 'Inactiva'),
      },
      {
        label: 'Acciones',
        render: (b) =>
          h(
            'div',
            { class: 'cell-actions' },
            h(
              'button',
              { type: 'button', class: 'btn btn-small', onclick: () => openBranchModal({ branch: b, onDone: list.load }) },
              'Editar',
            ),
          ),
      },
    ],
  });
  return {
    actions: [
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openBranchModal({ onDone: list.load }) }, 'Nueva sucursal'),
    ],
    el: list.el,
    load: list.load,
  };
}

function settingsTab() {
  const s = session.me.settings;
  const yellow = textInput({ value: String(s.expiryYellowDays), inputmode: 'numeric', maxlength: 3 });
  const red = textInput({ value: String(s.expiryRedDays), inputmode: 'numeric', maxlength: 3 });
  const min = textInput({ value: formatQuantity(s.lowStockMin).replaceAll(',', ''), inputmode: 'decimal', maxlength: 12 });
  const fields = {
    expiryYellowDays: field({ label: 'Aviso amarillo (días antes de vencer)', control: yellow }),
    expiryRedDays: field({ label: 'Aviso rojo (días antes de vencer)', control: red }),
    lowStockMin: field({
      label: 'Existencia mínima',
      control: min,
      hint: 'Un producto con esta cantidad o menos aparece como existencia baja. Con 0 solo avisa de los agotados.',
    }),
  };
  const save = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Guardar alertas');
  const form = h(
    'form',
    { class: 'panel stack', novalidate: true },
    h('h2', {}, 'Alertas'),
    h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
    ),
    h('div', {}, save),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errors = {};
    const minimum = parseQuantity(min.value, { allowZero: true });
    if (!minimum.ok) errors.lowStockMin = minimum.error;
    if (applyFieldErrors(fields, errors)) return;
    save.disabled = true;
    try {
      session.me.settings = await api('/api/settings', {
        method: 'PUT',
        body: { expiryYellowDays: yellow.value, expiryRedDays: red.value, lowStockMin: min.value },
      });
      applyFieldErrors(fields, {});
      toast('Alertas guardadas.');
    } catch (error) {
      if (!error.fields || !applyFieldErrors(fields, error.fields)) toast(error.message, { type: 'error' });
    } finally {
      save.disabled = false;
    }
  });

  return { actions: [], el: form, load: async () => {} };
}

function openCatalogNameModal({ kind, item, onDone }) {
  const name = textInput({ value: item.name, maxlength: 60 });
  const fields = { name: field({ label: kind.label, control: name, hint: kind.renameHint }) };
  openModal({
    title: `Cambiar nombre: ${item.name}`,
    size: 'sm',
    submitLabel: 'Guardar nombre',
    body: fields.name.el,
    onSubmit: async (modal) => {
      if (!name.value.trim()) {
        applyFieldErrors(fields, { name: kind.emptyMessage });
        return false;
      }
      // Con el mismo nombre se cierra sin guardar, para no avisar un cambio que no hubo.
      if (name.value.trim() === item.name) return;
      try {
        await api(`${kind.path}/${item.id}`, { method: 'PUT', body: { name: name.value } });
        await refreshMe();
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast(kind.renamedMessage);
      onDone();
    },
  });
}

// Desactivar no borra: los productos que ya la usan la conservan y se puede volver a activar.
function openCatalogActiveModal({ kind, item, onDone }) {
  const deactivate = item.active;
  let used = 'Ningún producto activo la usa.';
  if (item.products === 1) used = '1 producto activo la usa y la conserva.';
  if (item.products > 1) used = `${formatCount(item.products)} productos activos la usan y la conservan.`;
  openModal({
    title: `${deactivate ? 'Desactivar' : 'Activar'} ${kind.singular}: ${item.name}`,
    size: 'sm',
    danger: deactivate,
    submitLabel: deactivate ? 'Desactivar' : 'Activar',
    body: h(
      'p',
      {},
      deactivate
        ? `${used} No se podrá elegir al crear o editar otros productos. Se puede volver a activar.`
        : 'Se podrá elegir otra vez al crear o editar productos.',
    ),
    onSubmit: async (modal) => {
      try {
        await api(`${kind.path}/${item.id}`, { method: 'PUT', body: { active: !deactivate } });
        await refreshMe();
      } catch (error) {
        return showServerError(modal, {}, error);
      }
      toast(deactivate ? kind.deactivatedMessage : kind.activatedMessage);
      onDone();
    },
  });
}

// Panel de una lista de categorías o de unidades: agregar arriba y la tabla paginada debajo.
function catalogPanel(kind) {
  const list = pagedList({
    key: kind.listKey,
    path: kind.path,
    emptyText: kind.emptyText,
    columns: [
      { label: 'Nombre', className: 'cell-wrap', render: (item) => h('span', { class: 'cell-title' }, item.name) },
      { label: 'Productos', num: true, render: (item) => formatCount(item.products) },
      {
        label: 'Estado',
        render: (item) =>
          h('span', { class: `chip ${item.active ? 'chip-green' : 'chip-neutral'}` }, item.active ? 'Activa' : 'Desactivada'),
      },
      {
        label: 'Acciones',
        render: (item) =>
          h(
            'div',
            { class: 'cell-actions' },
            h(
              'button',
              { type: 'button', class: 'btn btn-small', onclick: () => openCatalogNameModal({ kind, item, onDone: list.load }) },
              'Cambiar nombre',
            ),
            h(
              'button',
              { type: 'button', class: 'btn btn-small', onclick: () => openCatalogActiveModal({ kind, item, onDone: list.load }) },
              item.active ? 'Desactivar' : 'Activar',
            ),
          ),
      },
    ],
  });
  const name = textInput({ maxlength: 60 });
  const nameField = field({ label: kind.newLabel, control: name, hint: kind.hint });
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary' }, kind.addLabel);
  const form = h('form', { class: 'catalog-add', novalidate: true }, nameField.el, h('div', {}, addButton));
  // El error habla del nombre anterior: al escribir otro ya no aplica.
  name.addEventListener('input', () => nameField.setError(''));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!name.value.trim()) return nameField.setError(kind.emptyMessage);
    addButton.disabled = true;
    try {
      await api(kind.path, { method: 'POST', body: { name: name.value } });
      await refreshMe();
      name.value = '';
      nameField.setError('');
      toast(kind.savedMessage);
      list.load();
    } catch (error) {
      nameField.setError(error.fields?.name ?? error.message);
    } finally {
      addButton.disabled = false;
    }
  });
  return { el: h('section', { class: 'panel stack' }, h('h2', {}, kind.title), form, list.el), load: list.load };
}

const CATALOG_KINDS = [
  {
    title: 'Categorías',
    singular: 'categoría',
    label: 'Nombre de la categoría',
    newLabel: 'Nueva categoría',
    hint: 'Sirve para todas las sucursales.',
    renameHint: 'El nombre cambia en todos los productos que la usan.',
    path: '/api/categories',
    listKey: 'admin-categories',
    addLabel: 'Agregar categoría',
    emptyText: 'Todavía no hay categorías. Agregar la primera arriba.',
    emptyMessage: 'Ingresar el nombre de la categoría.',
    savedMessage: 'Categoría agregada.',
    renamedMessage: 'Nombre de la categoría cambiado.',
    deactivatedMessage: 'Categoría desactivada.',
    activatedMessage: 'Categoría activada.',
  },
  {
    title: 'Unidades',
    singular: 'unidad',
    label: 'Nombre de la unidad',
    newLabel: 'Nueva unidad de medida',
    hint: 'En singular, por ejemplo galón o frasco de 100 ml. Sirve para todas las sucursales.',
    renameHint: 'En singular. El nombre cambia en todos los productos que la usan, en todas las sucursales.',
    path: '/api/units',
    listKey: 'admin-units',
    addLabel: 'Agregar unidad',
    emptyText: 'Todavía no hay unidades. Agregar la primera arriba.',
    emptyMessage: 'Ingresar el nombre de la unidad.',
    savedMessage: 'Unidad agregada.',
    renamedMessage: 'Nombre de la unidad cambiado.',
    deactivatedMessage: 'Unidad desactivada.',
    activatedMessage: 'Unidad activada.',
  },
];

function catalogTab() {
  const panels = CATALOG_KINDS.map(catalogPanel);
  return {
    actions: [],
    el: h(
      'div',
      { class: 'catalog-grid' },
      panels.map((p) => p.el),
    ),
    load: () => Promise.all(panels.map((p) => p.load())),
  };
}

// Intentos de entrar con un nombre que no existe: no hay usuario, se muestra el nombre escrito.
const LOGIN_ATTEMPT_ACTIONS = new Set(['login_failed', 'login_locked', 'login_blocked', 'user_blocked']);

const ACTION_LABELS = {
  login: 'Inicio de sesión',
  logout: 'Cierre de sesión',
  login_failed: 'Intento de inicio fallido',
  login_locked: 'Intento con usuario bloqueado',
  login_blocked: 'Intento con usuario bloqueado en todos los equipos',
  user_blocked: 'Usuario bloqueado en todos los equipos',
  user_unblocked: 'Usuario desbloqueado desde la terminal',
  login_branch_inactive: 'Intento con sucursal desactivada',
  session_expired: 'Sesión cerrada por inactividad',
  user_created: 'Usuario creado',
  user_updated: 'Usuario modificado',
  user_deactivated: 'Usuario desactivado',
  user_password_changed: 'Contraseña cambiada',
  branch_created: 'Sucursal creada',
  branch_updated: 'Sucursal modificada',
  category_created: 'Categoría creada',
  unit_created: 'Unidad de medida creada',
  category_updated: 'Categoría modificada',
  unit_updated: 'Unidad de medida modificada',
  settings_updated: 'Alertas modificadas',
  product_created: 'Producto creado',
  product_updated: 'Producto modificado',
  product_split: 'Producto copiado a la sucursal (catálogo por sucursal)',
  price_changed: 'Precio cambiado',
  inventory_entry: 'Entrada de inventario',
  inventory_output: 'Salida de inventario',
  operation_voided: 'Operación anulada',
  batch_updated: 'Lote corregido',
};

function auditTab() {
  const list = pagedList({
    key: 'admin-audit',
    path: '/api/audit',
    emptyText: 'Sin registros de auditoría.',
    columns: [
      { label: 'Fecha', render: (a) => h('span', { class: 'nowrap' }, dateTime(a.createdAt)) },
      { label: 'Acción', render: (a) => ACTION_LABELS[a.action] ?? a.action },
      // Sin usuario: un intento con un nombre que no existe (se muestra lo escrito) o un comando del servidor.
      {
        label: 'Usuario',
        className: 'cell-wrap',
        render: (a) => a.userName ?? (LOGIN_ATTEMPT_ACTIONS.has(a.action) ? a.entityId : 'Terminal del servidor'),
      },
      { label: 'Sucursal', className: 'cell-wrap', render: (a) => a.branchName ?? '' },
      {
        label: 'Antes',
        className: 'cell-wrap',
        render: (a) => h('span', { class: 'small' }, describeAuditValue(a.before, { timeZone: session.me.timeZone })),
      },
      {
        label: 'Después',
        className: 'cell-wrap',
        render: (a) => h('span', { class: 'small' }, describeAuditValue(a.after, { timeZone: session.me.timeZone })),
      },
    ],
  });
  return { actions: [], el: list.el, load: list.load };
}

export async function renderAdmin(container, { params }) {
  const tabs = TABS.filter((t) => can(t.permission));
  const tabKey = (tabs.find((t) => t.key === params.tab) ?? tabs[0]).key;
  const tab = { usuarios: usersTab, sucursales: branchesTab, ajustes: settingsTab, catalogos: catalogTab, auditoria: auditTab }[tabKey]();
  append(clear(container), [
    pageHead('Administración', null, ...tab.actions),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Secciones de administración' },
      tabs.map((t) => h('a', { href: `#/admin/${t.key}`, 'aria-current': t.key === tabKey ? 'page' : null }, t.label)),
    ),
    tab.el,
  ]);
  await tab.load();
}
