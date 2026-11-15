import { h } from '../ui/dom.js';
import { brandMark } from '../ui/brand.js';
import { field } from '../ui/field.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';

const UNEXPECTED =
  'No se pudo completar la acción. Lo que ya estaba guardado no se perdió. Intentar de nuevo y, si se repite, avisar al administrador.';

// Tarjeta con el logo arriba, la misma de la web temporal: inicio de sesión, cambio de clave y preparación.
export function authCard(root, { title, intro, form, wide = false, footer = null }) {
  root.replaceChildren(
    h(
      'main',
      { id: 'main', class: 'login', tabindex: '-1' },
      h(
        'div',
        { class: `login-card${wide ? ' login-card-wide' : ''}` },
        h('div', { class: 'login-brand' }, brandMark()),
        h('div', { class: 'login-body' }, h('h1', {}, title), intro ? h('p', { class: 'muted' }, intro) : null, form, footer),
      ),
    ),
  );
}

export function passwordInput(autocomplete) {
  return h('input', { class: 'input', type: 'password', autocomplete, maxlength: 128 });
}

// Formulario con validación junto a cada campo (RD-22) y botón desactivado mientras procesa (RD-30).
// fields: [{ name, label, input, hint?, check(value, values) -> mensaje o '' }].
export function authForm({ fields, submitLabel, busyLabel, onSubmit, message = '' }) {
  const formError = h('div', { class: 'form-error', role: 'alert', hidden: !message }, message);
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel);
  const wrapped = fields.map((f) => ({ ...f, ui: field({ label: f.label, control: f.input, hint: f.hint }) }));
  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    formError,
    wrapped.map((f) => f.ui.el),
    h('div', { class: 'actions' }, submit),
  );
  let busy = false;

  function values() {
    return Object.fromEntries(wrapped.map((f) => [f.name, f.input.value]));
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    formError.hidden = true;
    const current = values();
    let firstInvalid = null;
    for (const f of wrapped) {
      const problem = f.check?.(current[f.name], current) ?? '';
      f.ui.setError(problem);
      if (problem && !firstInvalid) firstInvalid = f.input;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    submit.textContent = busyLabel;
    try {
      await onSubmit(current);
    } catch (error) {
      const target = error instanceof ApiError && error.field ? wrapped.find((f) => f.name === error.field) : null;
      if (target) {
        target.ui.setError(error.message);
        target.input.focus();
      } else {
        if (!(error instanceof ApiError)) reportError(error);
        formError.textContent = error instanceof ApiError ? error.message : UNEXPECTED;
        formError.hidden = false;
        wrapped.find((f) => f.input.type === 'password')?.input.focus();
      }
    } finally {
      busy = false;
      submit.removeAttribute('aria-disabled');
      submit.textContent = submitLabel;
    }
  });
  return { form, inputs: Object.fromEntries(wrapped.map((f) => [f.name, f.input])) };
}

const required = (message) => (value) => (value.trim() ? '' : message);

export function renderLogin(root, { message = '', onDone, helpHref }) {
  const username = h('input', { class: 'input', autocomplete: 'username', maxlength: 40, spellcheck: 'false' });
  const password = passwordInput('current-password');
  const { form } = authForm({
    message,
    submitLabel: 'Entrar',
    busyLabel: 'Entrando...',
    fields: [
      { name: 'username', label: 'Usuario', input: username, check: required('Ingresar el usuario.') },
      { name: 'password', label: 'Clave', input: password, check: (v) => (v ? '' : 'Ingresar la clave.') },
    ],
    onSubmit: async (values) => {
      try {
        onDone(await call('session.login', values));
      } catch (error) {
        password.value = '';
        throw error;
      }
    },
  });
  authCard(root, {
    title: 'Iniciar sesión',
    intro: 'Entrar con el usuario asignado.',
    form,
    footer: h('p', { class: 'login-help' }, h('a', { href: helpHref }, 'Ayuda para entrar')),
  });
  username.focus();
}

// Cambio de clave: obligatorio en el primer ingreso o después de que el administrador la restablece.
export function changePasswordFields() {
  const current = passwordInput('current-password');
  const next = passwordInput('new-password');
  const repeat = passwordInput('new-password');
  return [
    { name: 'currentPassword', label: 'Clave actual', input: current, check: (v) => (v ? '' : 'Ingresar la clave actual.') },
    {
      name: 'newPassword',
      label: 'Clave nueva',
      input: next,
      hint: 'Al menos 8 caracteres.',
      check: (v, all) => {
        if (!v) return 'Ingresar la clave nueva.';
        if (v.length < 8) return 'La clave tiene que tener al menos 8 caracteres.';
        if (v === all.currentPassword) return 'La clave nueva tiene que ser distinta de la actual.';
        return '';
      },
    },
    {
      name: 'repeatPassword',
      label: 'Repetir la clave nueva',
      input: repeat,
      check: (v, all) => (v === all.newPassword ? '' : 'Las dos claves nuevas no coinciden. Escribirlas de nuevo.'),
    },
  ];
}

export function renderRequiredPasswordChange(root, { user, onDone, onLogout }) {
  const { form, inputs } = authForm({
    submitLabel: 'Guardar clave',
    busyLabel: 'Guardando...',
    fields: changePasswordFields(),
    onSubmit: async ({ currentPassword, newPassword }) => onDone(await call('session.changePassword', { currentPassword, newPassword })),
  });
  authCard(root, {
    title: 'Cambiar la clave',
    intro: `${user.fullName}: antes de seguir hay que elegir una clave propia. La clave actual es la que se usó para entrar.`,
    form,
    footer: h('p', { class: 'login-help' }, h('button', { type: 'button', class: 'btn-link', onclick: onLogout }, 'Salir sin cambiarla')),
  });
  inputs.currentPassword.focus();
}
