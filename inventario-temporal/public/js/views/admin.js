import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { applyFieldErrors, field, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { loadListState, saveListState, session } from '../state.js';
import { dataTable, dateTime, pageHead } from './common.js';
import { formatQuantity } from '../shared/format.js';
import { parseQuantity } from '../shared/quantity.js';

const TABS = [
  { key: 'usuarios', label: 'Usuarios' },
  { key: 'sucursales', label: 'Sucursales' },
  { key: 'ajustes', label: 'Alertas y categorías' },
  { key: 'auditoria', label: 'Auditoría' },
];
const ROLE_LABELS = { cashier: 'Cajero', admin: 'Administrador' };

function serverError(modal, fields, error) {
  if (error.fields && applyFieldErrors(fields, error.fields)) return false;
  modal.setFormError(error.message);
  return false;
}

// Lista paginada genérica para las pestañas de administración.
function pagedList({ key, path, columns, emptyText }) {
  const state = loadListState(key, { page: 1, pageSize: 25 });
  const el = h('div', {});
  async function load() {
    el.replaceChildren(loadingState());
    let data;
    try {
      data = await api(path, { query: { page: state.page, pageSize: state.pageSize } });
    } catch (error) {
      el.replaceChildren(errorState(error, load));
      return;
    }
    if (data.total === 0) return el.replaceChildren(emptyState(emptyText));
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

function branchOptions() {
  return session.me.branches.map((b) => ({ value: b.id, label: b.name }));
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
  const branch = createSelect({ options: branchOptions(), value: user?.branchId ?? null });
  const password = editing ? null : textInput({ type: 'password', maxlength: 128, autocomplete: 'new-password' });
  const active = editing ? createCheckbox({ label: 'Usuario activo', checked: user.active }) : null;
  const fields = {
    fullName: field({ label: 'Nombre de la persona', control: fullName, span2: true }),
    username: field({ label: 'Usuario para entrar', control: username, hint: 'Letras sin tilde, números, punto o guion.' }),
    role: field({ label: 'Rol', control: role }),
    branchId: field({ label: 'Sucursal', control: branch }),
  };
  if (password) fields.password = field({ label: 'Contraseña', control: password, hint: 'Mínimo 8 caracteres.' });
  fields.branchId.el.hidden = (user?.role ?? 'cashier') !== 'cashier';
  openModal({
    title: editing ? `Editar usuario: ${user.fullName}` : 'Nuevo usuario',
    size: 'md',
    submitLabel: editing ? 'Guardar cambios' : 'Crear usuario',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
      active
        ? h(
            'div',
            { class: 'span-2' },
            active.el,
            h('p', { class: 'field-hint' }, 'Un usuario inactivo no puede entrar; su historial se conserva.'),
          )
        : null,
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
        return serverError(modal, fields, error);
      }
      toast(editing ? 'Usuario actualizado.' : `Usuario creado: ${username.value.trim().toLowerCase()}.`);
      onDone();
    },
  });
}

function openPasswordModal({ user }) {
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
        return serverError(modal, fields, error);
      }
      toast('Contraseña cambiada. El usuario ya puede entrar con la nueva.');
    },
  });
}

function usersTab() {
  const list = pagedList({
    key: 'admin-users',
    path: '/api/users',
    emptyText: 'No hay usuarios.',
    columns: [
      { label: 'Nombre', render: (u) => h('span', { class: 'cell-title' }, u.fullName) },
      { label: 'Usuario', render: (u) => u.username },
      { label: 'Rol', render: (u) => ROLE_LABELS[u.role] },
      { label: 'Sucursal', render: (u) => u.branchName ?? 'Todas' },
      {
        label: 'Estado',
        render: (u) =>
          h(
            'span',
            { class: `chip ${u.active ? 'chip-green' : 'chip-neutral'}` },
            !u.active ? 'Inactivo' : u.locked ? 'Bloqueado' : 'Activo',
          ),
      },
      {
        label: 'Acciones',
        render: (u) =>
          h(
            'div',
            { class: 'cell-actions' },
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => openUserModal({ user: u, onDone: list.load }) }, 'Editar'),
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => openPasswordModal({ user: u }) }, 'Contraseña'),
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
  const me = await api('/api/auth/me');
  session.me = me;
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
        return serverError(modal, fields, error);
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
      { label: 'Sucursal', render: (b) => h('span', { class: 'cell-title' }, b.name) },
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
      hint: 'Un producto con esta cantidad o menos aparece como existencia baja.',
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
    if (!parseQuantity(min.value).ok) errors.lowStockMin = parseQuantity(min.value).error;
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

  const categoryName = textInput({ maxlength: 60 });
  const categoryField = field({ label: 'Nueva categoría', control: categoryName });
  const categoryList = h('p', {});
  const renderCategories = () =>
    (categoryList.textContent = `Categorías actuales: ${session.me.categories.map((c) => c.name).join(', ')}.`);
  renderCategories();
  const addButton = h('button', { type: 'submit', class: 'btn' }, 'Agregar categoría');
  const categoryForm = h(
    'form',
    { class: 'panel stack', novalidate: true },
    h('h2', {}, 'Categorías'),
    categoryList,
    categoryField.el,
    h('div', {}, addButton),
  );
  categoryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!categoryName.value.trim()) return categoryField.setError('Ingresar el nombre de la categoría.');
    addButton.disabled = true;
    try {
      await api('/api/categories', { method: 'POST', body: { name: categoryName.value } });
      await refreshMe();
      categoryName.value = '';
      categoryField.setError('');
      renderCategories();
      toast('Categoría agregada.');
    } catch (error) {
      categoryField.setError(error.fields?.name ?? error.message);
    } finally {
      addButton.disabled = false;
    }
  });
  return { actions: [], el: h('div', {}, form, categoryForm), load: async () => {} };
}

const ACTION_LABELS = {
  login: 'Inicio de sesión',
  logout: 'Cierre de sesión',
  login_failed: 'Intento de inicio fallido',
  login_locked: 'Intento con usuario bloqueado',
  session_expired: 'Sesión cerrada por inactividad',
  user_created: 'Usuario creado',
  user_updated: 'Usuario modificado',
  user_deactivated: 'Usuario desactivado',
  user_password_changed: 'Contraseña cambiada',
  branch_created: 'Sucursal creada',
  branch_updated: 'Sucursal modificada',
  category_created: 'Categoría creada',
  settings_updated: 'Alertas modificadas',
  product_created: 'Producto creado',
  product_updated: 'Producto modificado',
  price_changed: 'Precio cambiado',
  inventory_entry: 'Entrada de inventario',
  inventory_output: 'Salida de inventario',
  operation_voided: 'Operación anulada',
};

const FIELD_LABELS = {
  product: 'producto',
  name: 'nombre',
  code: 'código',
  quantity: 'cantidad',
  lotCode: 'lote',
  expiresOn: 'vence',
  unitCostCents: 'costo (centavos)',
  salePriceCents: 'precio (centavos)',
  costCents: 'costo (centavos)',
  sale_price_cents: 'precio (centavos)',
  cost_cents: 'costo (centavos)',
  reason: 'motivo',
  note: 'nota',
  usedExpired: 'incluye vencido',
  kind: 'tipo',
  username: 'usuario',
  fullName: 'nombre',
  role: 'rol',
  branchName: 'sucursal',
  active: 'activo',
  locked: 'bloqueado',
  unit: 'unidad',
  allows_fraction: 'por fracción',
  tracks_expiry: 'tiene vencimiento',
  expiryYellowDays: 'aviso amarillo',
  expiryRedDays: 'aviso rojo',
  lowStockMin: 'mínimo (milésimas)',
};
const HIDDEN_FIELDS = new Set(['id', 'branchId', 'category_id', 'categoryId', 'createdAt', 'voidId']);

function describe(value) {
  if (!value) return '';
  return Object.entries(value)
    .filter(([k, v]) => v !== null && v !== '' && !HIDDEN_FIELDS.has(k))
    .map(([k, v]) => `${FIELD_LABELS[k] ?? k}: ${v === true ? 'sí' : v === false ? 'no' : v}`)
    .join(' · ');
}

function auditTab() {
  const list = pagedList({
    key: 'admin-audit',
    path: '/api/audit',
    emptyText: 'Sin registros de auditoría.',
    columns: [
      { label: 'Fecha', render: (a) => h('span', { class: 'nowrap' }, dateTime(a.createdAt)) },
      { label: 'Acción', render: (a) => ACTION_LABELS[a.action] ?? a.action },
      { label: 'Usuario', render: (a) => a.userName ?? (a.entityId && a.entity === 'user' ? a.entityId : '') },
      { label: 'Sucursal', render: (a) => a.branchName ?? '' },
      { label: 'Antes', render: (a) => h('span', { class: 'small' }, describe(a.before)) },
      { label: 'Después', render: (a) => h('span', { class: 'small' }, describe(a.after)) },
    ],
  });
  return { actions: [], el: list.el, load: list.load };
}

export async function renderAdmin(container, { params }) {
  const tabKey = TABS.some((t) => t.key === params.tab) ? params.tab : 'usuarios';
  const tab = { usuarios: usersTab, sucursales: branchesTab, ajustes: settingsTab, auditoria: auditTab }[tabKey]();
  container.replaceChildren(
    pageHead('Administración', null, ...tab.actions),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Secciones de administración' },
      TABS.map((t) => h('a', { href: `#/admin/${t.key}`, 'aria-current': t.key === tabKey ? 'page' : null }, t.label)),
    ),
    tab.el,
  );
  await tab.load();
}
