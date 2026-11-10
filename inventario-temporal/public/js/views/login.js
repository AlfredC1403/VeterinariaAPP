import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';

export function renderLogin(container, { message, onLogin }) {
  const username = textInput({ autocomplete: 'username', maxlength: 40 });
  const password = textInput({ type: 'password', autocomplete: 'current-password', maxlength: 128 });
  const userField = field({ label: 'Usuario', control: username });
  const passField = field({ label: 'Contraseña', control: password });
  const formError = h('div', { class: 'form-error', role: 'alert', hidden: !message }, message ?? '');
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Entrar');

  const form = h('form', { class: 'stack', novalidate: true }, formError, userField.el, passField.el, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formError.hidden = true;
    userField.setError(username.value.trim() ? '' : 'Ingresar el usuario.');
    passField.setError(password.value ? '' : 'Ingresar la contraseña.');
    if (!username.value.trim()) return username.focus();
    if (!password.value) return password.focus();
    submit.disabled = true;
    submit.textContent = 'Entrando...';
    try {
      await api('/api/auth/login', { method: 'POST', body: { username: username.value, password: password.value } });
      await onLogin();
    } catch (error) {
      formError.textContent = error.message;
      formError.hidden = false;
      password.value = '';
      password.focus();
    } finally {
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });

  container.replaceChildren(
    h(
      'main',
      { class: 'login' },
      h(
        'div',
        { class: 'panel stack' },
        h('div', {}, h('h1', {}, 'Inventario'), h('p', { class: 'muted' }, 'Iniciar sesión con el usuario asignado.')),
        form,
      ),
    ),
  );
  username.focus();
}
