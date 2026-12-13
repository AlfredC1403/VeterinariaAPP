import { h } from '../ui/dom.js';
import { brandMark } from '../ui/brand.js';
import { formFields, passwordInput, passwordPairDefs, required } from '../ui/form.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { UNEXPECTED_MESSAGE } from '../shared/messages.js';
import { PASSWORD_MIN, passwordProblem } from '../shared/passwords.js';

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

// Formulario con validación junto a cada campo (RD-22) y botón desactivado mientras procesa (RD-30).
// fields: las definiciones de formFields, con un input en cada una.
export function authForm({ fields, submitLabel, busyLabel, onSubmit, message = '' }) {
  const formError = h('div', { class: 'form-error', role: 'alert', hidden: !message }, message);
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel);
  const inputs = formFields(fields);
  const form = h('form', { class: 'stack', novalidate: true }, formError, inputs.els, h('div', { class: 'actions' }, submit));
  let busy = false;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    formError.hidden = true;
    if (!inputs.validate()) return;
    busy = true;
    submit.setAttribute('aria-disabled', 'true');
    submit.textContent = busyLabel;
    try {
      await onSubmit(inputs.values());
    } catch (error) {
      if (!inputs.showError(error)) {
        if (!(error instanceof ApiError)) reportError(error);
        formError.textContent = error instanceof ApiError ? error.message : UNEXPECTED_MESSAGE;
        formError.hidden = false;
        fields.find((f) => f.input?.type === 'password')?.input.focus();
      }
    } finally {
      busy = false;
      submit.removeAttribute('aria-disabled');
      submit.textContent = submitLabel;
    }
  });
  return { form, inputs: Object.fromEntries(fields.map((f) => [f.name, f.input])) };
}

export function renderLogin(root, { message = '', onDone, helpHref }) {
  const version = h('p', { class: 'login-version' });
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
    footer: [h('p', { class: 'login-help' }, h('a', { href: helpHref }, 'Ayuda para entrar')), version],
  });
  username.focus();
  // La versión dice qué tiene instalado cada sucursal. Si no se puede leer, la línea queda vacía y se puede entrar igual.
  call('app.info')
    .then((info) => {
      version.textContent = `Versión ${info.version}`;
    })
    .catch((error) => {
      if (!(error instanceof ApiError)) reportError(error);
    });
}

// Cambio de clave: obligatorio en el primer ingreso o después de que el administrador la restablece.
export function changePasswordFields() {
  return [
    {
      name: 'currentPassword',
      label: 'Clave actual',
      input: passwordInput('current-password'),
      check: (v) => (v ? '' : 'Ingresar la clave actual.'),
    },
    ...passwordPairDefs({
      name: 'newPassword',
      label: 'Clave nueva',
      repeatName: 'repeatPassword',
      repeatLabel: 'Repetir la clave nueva',
      hint: `Al menos ${PASSWORD_MIN} caracteres.`,
      check: (v, all) => {
        if (!v) return 'Ingresar la clave nueva.';
        if (v === all.currentPassword) return 'La clave nueva tiene que ser distinta de la actual.';
        return passwordProblem(v);
      },
      mismatch: 'Las dos claves nuevas no coinciden. Escribirlas de nuevo.',
    }),
  ];
}

export function renderRequiredPasswordChange(root, { user, onDone, onLogout, helpHref }) {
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
    footer: h(
      'p',
      { class: 'login-help' },
      h('a', { href: helpHref }, 'Ayuda para cambiar la clave'),
      h('button', { type: 'button', class: 'btn-link', onclick: onLogout }, 'Salir sin cambiarla'),
    ),
  });
  inputs.currentPassword.focus();
}
