import { h } from '../ui/dom.js';
import { openFormModal, required } from '../ui/form.js';
import { errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { createSwitch } from '../ui/switch.js';
import { can } from '../shared/permissions.js';
import { attentionChanged } from '../ui/attention.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatDays, formatMoney, formatQuantity, NO_DATA, NOT_SET, quantityToPlain } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { parseQuantity } from '../shared/quantity.js';
import { BRANCH_NAME_MAX, WHOLE_TEXT_MAX, wholeFieldProblem, wholeNumber } from '../shared/branch-settings.js';

const days = (n) => `${formatDays(n)} antes de vencer`;

function wholeInput(value) {
  return h('input', { class: 'input', inputmode: 'numeric', maxlength: WHOLE_TEXT_MAX, value: String(value) });
}

function settingsDefs(s) {
  const whole = (name) => (value, all) =>
    wholeFieldProblem(name, wholeNumber(value), { expiryWarningDays: wholeNumber(all.expiryWarningDays) });
  return [
    {
      name: 'branchName',
      label: 'Nombre de la sucursal',
      input: h('input', { class: 'input', maxlength: BRANCH_NAME_MAX, value: s.branchName ?? '' }),
      hint: 'Aparece arriba en la pantalla y en la auditoría.',
      check: required('Ingresar el nombre de la sucursal.'),
    },
    {
      name: 'expiryWarningDays',
      label: 'Alerta amarilla, días antes de vencer',
      input: wholeInput(s.expiryWarningDays),
      hint: 'De 1 a 365.',
      check: whole('expiryWarningDays'),
    },
    {
      name: 'expiryUrgentDays',
      label: 'Alerta roja, días antes de vencer',
      input: wholeInput(s.expiryUrgentDays),
      hint: 'Menos días que la alerta amarilla.',
      check: whole('expiryUrgentDays'),
    },
    {
      name: 'minQuantityMilli',
      label: 'Cantidad mínima',
      input: h('input', { class: 'input', inputmode: 'decimal', maxlength: 15, value: quantityToPlain(s.minQuantityMilli) }),
      hint: 'Un producto con esta cantidad o menos se marca como por acabarse. Admite decimales, por ejemplo 2.5. Se puede dejar vacío: queda Sin definir.',
      check: (v) => parseQuantity(v, { required: false }).error ?? '',
    },
    {
      name: 'fixedFundCents',
      label: 'Fondo fijo de la caja (L)',
      input: h('input', { class: 'input', inputmode: 'decimal', maxlength: 18, value: centsToPlain(s.fixedFundCents) }),
      hint: 'El efectivo con que se abrirá la caja cada día. Puede ser 0. Se puede dejar vacío: queda Sin definir.',
      check: (v) => parseMoney(v, { required: false }).error ?? '',
    },
  ];
}

// Convierte lo escrito en la pantalla a lo que guarda la capa de datos: centavos, milésimas y enteros.
function toSettings(v) {
  return {
    branchName: v.branchName,
    expiryWarningDays: wholeNumber(v.expiryWarningDays),
    expiryUrgentDays: wholeNumber(v.expiryUrgentDays),
    minQuantityMilli: parseQuantity(v.minQuantityMilli, { required: false }).value,
    fixedFundCents: parseMoney(v.fixedFundCents, { required: false }).value,
  };
}

function fact(label, value) {
  return [h('dt', {}, label), h('dd', {}, value)];
}

function createTestModePanel() {
  const body = h('div', {});
  const el = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'settings-test-mode' },
    h('h2', { id: 'settings-test-mode' }, 'Puesta en marcha'),
    body,
  );

  async function load() {
    body.replaceChildren(loadingState('Cargando el modo pruebas...'));
    try {
      draw((await call('settings.testMode')).testMode);
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      body.replaceChildren(errorState({ message: 'No se pudo cargar el modo pruebas. Intentar de nuevo.', retry: load }));
    }
  }

  function draw(testMode) {
    const control = createSwitch({
      label: 'Modo pruebas',
      checked: testMode,
      onChange: async (value) => {
        control.disabled = true;
        try {
          testMode = (await call('settings.setTestMode', { testMode: value })).testMode;
          toast(testMode ? 'Modo pruebas activado.' : 'Modo pruebas desactivado.');
        } catch (error) {
          if (!(error instanceof ApiError)) reportError(error);
          toast(error instanceof ApiError ? error.message : 'No se pudo cambiar el modo pruebas. Intentar de nuevo.', { type: 'error' });
        } finally {
          control.checked = testMode;
          control.disabled = false;
        }
      },
    });
    body.replaceChildren(
      control.el,
      h('p', { class: 'field-hint' }, 'Para la etapa junto al libro. Lo registrado se conserva al desactivarlo.'),
    );
  }

  load();
  return el;
}

export function renderSettings(main, { user, onBranchNameChanged }) {
  const content = h('div', { class: 'stack' });
  let current = null;
  // El modo pruebas no se ve en pantalla ni en el manual: solo el superadmin tiene este panel (plan, sección 7).
  // Carga aparte: si falla, el resto de la configuración se sigue viendo.
  const extraPanels = can(user, 'tools.technical') ? [createTestModePanel()] : [];
  // Sin datos cargados no hay qué cambiar: el botón queda inactivo mientras carga o si falló la carga.
  const editButton = h(
    'button',
    { type: 'button', class: 'btn btn-primary', 'aria-disabled': 'true', onclick: () => edit() },
    'Cambiar la configuración',
  );

  async function load() {
    current = null;
    editButton.setAttribute('aria-disabled', 'true');
    content.replaceChildren(loadingState('Cargando la configuración...'));
    try {
      current = await call('settings.branch');
      draw();
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      content.replaceChildren(errorState({ retry: load }), ...extraPanels);
    }
  }

  function draw() {
    const s = current;
    editButton.removeAttribute('aria-disabled');
    const panel = (id, title, facts) =>
      h('section', { class: 'panel', 'aria-labelledby': id }, h('h2', { id }, title), h('dl', { class: 'facts' }, facts));
    content.replaceChildren(
      panel('settings-branch', 'Sucursal', [...fact('Nombre', s.branchName ?? NO_DATA)]),
      panel('settings-alerts', 'Alertas de inventario', [
        ...fact('Alerta amarilla', days(s.expiryWarningDays)),
        ...fact('Alerta roja', days(s.expiryUrgentDays)),
        ...fact('Cantidad mínima', s.minQuantityMilli === null ? NOT_SET : formatQuantity(s.minQuantityMilli)),
      ]),
      panel('settings-cash', 'Caja', [...fact('Fondo fijo', s.fixedFundCents === null ? NOT_SET : formatMoney(s.fixedFundCents))]),
      ...extraPanels,
    );
  }

  function edit() {
    if (!current) return;
    openFormModal({
      title: 'Cambiar la configuración',
      size: 'md',
      submitLabel: 'Guardar',
      defs: settingsDefs(current),
      send: (v) => call('settings.update', toSettings(v)),
      done: (saved) => {
        if (JSON.stringify(saved) === JSON.stringify(current)) return;
        const renamed = saved.branchName !== current.branchName;
        current = saved;
        attentionChanged();
        toast('Configuración guardada.');
        draw();
        if (renamed) onBranchNameChanged(saved.branchName);
      },
    });
  }

  main.replaceChildren(h('div', { class: 'page-head' }, h('h1', {}, 'Configuración de la sucursal'), editButton), content);
  load();
}
