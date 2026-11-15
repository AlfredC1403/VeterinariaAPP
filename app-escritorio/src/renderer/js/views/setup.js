import { h } from '../ui/dom.js';
import { call } from '../api.js';
import { authCard, authForm, passwordInput } from './auth.js';

const passwordCheck = (v) => {
  if (!v) return 'Ingresar la clave.';
  return v.length < 8 ? 'La clave tiene que tener al menos 8 caracteres.' : '';
};

// Primer arranque, lo hace quien instala. No está en el manual: el cliente nunca ve esta pantalla.
export function renderSetup(root, { onDone }) {
  const branch = h('input', { class: 'input', maxlength: 60 });
  const { form, inputs } = authForm({
    submitLabel: 'Preparar',
    busyLabel: 'Preparando...',
    fields: [
      {
        name: 'branchName',
        label: 'Nombre de la sucursal',
        input: branch,
        check: (v) => (v.trim() ? '' : 'Ingresar el nombre de la sucursal.'),
      },
      {
        name: 'superadminUsername',
        label: 'Usuario del superadmin',
        input: h('input', { class: 'input', maxlength: 40, autocomplete: 'off', spellcheck: 'false' }),
        hint: 'De 3 a 40 letras sin tilde, números, puntos o guiones.',
        check: (v) => (v.trim() ? '' : 'Ingresar el usuario.'),
      },
      { name: 'superadminPassword', label: 'Clave del superadmin', input: passwordInput('new-password'), check: passwordCheck },
      {
        name: 'superadminRepeat',
        label: 'Repetir la clave del superadmin',
        input: passwordInput('new-password'),
        check: (v, all) => (v === all.superadminPassword ? '' : 'Las dos claves no coinciden. Escribirlas de nuevo.'),
      },
      {
        name: 'adminPassword',
        label: 'Clave inicial del administrador',
        input: passwordInput('off'),
        hint: 'Usuario: administrador. La cambia al entrar por primera vez.',
        check: passwordCheck,
      },
      {
        name: 'cashierPassword',
        label: 'Clave inicial del cajero',
        input: passwordInput('off'),
        hint: 'Usuario: cajero. La cambia al entrar por primera vez.',
        check: passwordCheck,
      },
    ],
    // eslint-disable-next-line no-unused-vars
    onSubmit: async ({ superadminRepeat, ...values }) => {
      await call('setup.run', values);
      onDone();
    },
  });
  authCard(root, {
    title: 'Preparar esta computadora',
    intro: 'Se hace una sola vez, al instalar. Crea los usuarios de la sucursal.',
    form,
    wide: true,
  });
  inputs.branchName.focus();
}
