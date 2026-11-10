import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { brandMark } from '../ui/brand.js';
import { field, textInput } from '../ui/field.js';
import { waitingByUser } from '../shared/sync-queue.js';
import { queueItems } from '../offline/sync.js';

// Avisa qué quedó sin subir en este navegador y quién tiene que entrar para que se suba.
async function waitingNotice(slot) {
  const groups = waitingByUser(await queueItems());
  if (!groups.length) return;
  const list = groups.map((g) => `${g.count === 1 ? '1 operación' : `${g.count} operaciones`} de ${g.userName}`).join(', ');
  slot.textContent = `En este navegador hay entradas o salidas sin subir: ${list}. Se suben cuando esa persona entre aquí con su usuario y haya internet.`;
  slot.hidden = false;
}

export const OFFLINE_ENTRY_MESSAGE = 'Sin conexión con el servidor. Para entrar en este equipo hace falta internet.';
// nginx responde 429 cuando desde una misma IP llegan demasiados intentos por minuto.
const TOO_MANY_ATTEMPTS_MESSAGE = 'Demasiados intentos desde este equipo. Esperar un minuto y volver a intentar.';

function loginErrorMessage(error) {
  if (error.offline) return OFFLINE_ENTRY_MESSAGE;
  if (error.status === 429) return TOO_MANY_ATTEMPTS_MESSAGE;
  return error.message;
}

// beforeLogin: se espera antes de enviar el usuario y la contraseña; si devuelve un texto, se muestra y no se entra.
export function renderLogin(container, { message, onLogin, beforeLogin }) {
  const username = textInput({ autocomplete: 'username', maxlength: 40 });
  const password = textInput({ type: 'password', autocomplete: 'current-password', maxlength: 128 });
  const userField = field({ label: 'Usuario', control: username });
  const passField = field({ label: 'Contraseña', control: password });
  const formError = h('div', { class: 'form-error', role: 'alert', hidden: !message }, message ?? '');
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Entrar');

  const waiting = h('p', { class: 'form-notice', role: 'status', hidden: true });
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
      const blocked = await beforeLogin?.();
      if (blocked) throw new Error(blocked);
      await api('/api/auth/login', { method: 'POST', body: { username: username.value, password: password.value } });
      await onLogin();
    } catch (error) {
      formError.textContent = loginErrorMessage(error);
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
        { class: 'login-card' },
        h('div', { class: 'login-brand' }, brandMark()),
        h(
          'div',
          { class: 'login-body stack' },
          h('div', {}, h('h1', {}, 'Inventario'), h('p', { class: 'muted' }, 'Iniciar sesión con el usuario asignado.')),
          waiting,
          form,
        ),
      ),
    ),
  );
  username.focus();
  waitingNotice(waiting);
}
