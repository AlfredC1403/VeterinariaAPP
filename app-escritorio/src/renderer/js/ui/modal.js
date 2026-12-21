import { h, uid } from './dom.js';
import { moveToastsInto, moveToastsOut } from './toast.js';
import { ApiError } from '../api.js';
import { reportError } from '../errors.js';
import { UNEXPECTED_MESSAGE } from '../shared/messages.js';

const SIZES = ['sm', 'md', 'lg'];
const CANDIDATES = 'button, [href], input, textarea, [tabindex]';
const DANGER_CONFIRM = 'Esta acción no se puede deshacer.';

// Lo que Tab recorre: los radios no elegidos, los días del calendario y las acciones de un menú tienen tabindex -1.
function tabbable(container) {
  return [...container.querySelectorAll(CANDIDATES)].filter(
    (el) => !el.disabled && !el.hidden && el.tabIndex >= 0 && el.offsetParent !== null,
  );
}

// Tab y Shift+Tab no sacan el foco de container. Lo usan el modal y el panel de ayuda.
export function trapTab(event, container) {
  const items = tabbable(container);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

let current = null;
const closeListeners = new Set();

// fn se llama cada vez que se cierra un modal, antes de su onClose. Devuelve la función que la quita.
export function onModalClose(fn) {
  closeListeners.add(fn);
  return () => closeListeners.delete(fn);
}

// Modal de RD-16 y RD-17. size: sm (informativo o hasta 2 campos), md (3 a 6) o lg (más, tablas o secciones).
// danger: botón rojo que pide confirmar con confirmText; check, si está, revisa los campos antes.
// Si onSubmit devuelve false, el modal queda abierto.
// onBusyCancel: Cancelar y Esc siguen activos mientras guarda; lo llaman para que lo pendiente termine, y el modal se
// cierra cuando termina, sin mostrar su error.
// holdMs: Enter no acepta hasta pasado ese lapso ni mientras la tecla siga mantenida; el clic y Esc sí.
export function openModal({
  title,
  size,
  body,
  submitLabel = 'Guardar',
  busyLabel = 'Guardando...',
  danger = false,
  confirmText = DANGER_CONFIRM,
  onBusyCancel = null,
  holdMs = 0,
  check = null,
  onSubmit,
  onClose,
}) {
  if (!SIZES.includes(size)) throw new Error(`Tamaño de modal desconocido: ${size}`);
  if (current) return null;
  const openedAt = Date.now();
  const titleId = uid('modal-title');
  let dirty = false;
  let busy = false;
  let cancelling = false;
  const previousFocus = document.activeElement;

  const formError = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const toasts = h('div', { class: 'modal-toasts', role: 'status', 'aria-live': 'polite' });
  const submit = onSubmit ? h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, submitLabel) : null;
  const cancel = h('button', { type: 'button', class: 'btn', onclick: () => requestClose() }, onSubmit ? 'Cancelar' : 'Cerrar');

  const keepEditing = h('button', { type: 'button', class: 'btn btn-small', onclick: () => hideBar(discard) }, 'Seguir editando');
  const discard = h(
    'div',
    { class: 'modal-bar', role: 'alert', hidden: true },
    h('span', {}, 'Hay cambios sin guardar.'),
    h(
      'div',
      { class: 'actions' },
      keepEditing,
      h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => close() }, 'Descartar cambios'),
    ),
  );
  const goBack = h('button', { type: 'button', class: 'btn btn-small', onclick: () => !busy && hideBar(confirmBar) }, 'Volver');
  const confirmSubmit = h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => runSubmit() }, submitLabel);
  const confirmBar = h(
    'div',
    { class: 'modal-bar', role: 'alert', hidden: true },
    h('span', {}, confirmText),
    h('div', { class: 'actions' }, goBack, confirmSubmit),
  );
  const form = h(
    'form',
    {
      class: `modal modal-${size}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      novalidate: true,
    },
    h('div', { class: 'modal-head' }, h('h2', { id: titleId }, title)),
    toasts,
    discard,
    confirmBar,
    // Solo el cuerpo se desplaza: título, avisos y botones quedan a la vista. Los desplegables no salen de él.
    h('div', { class: 'modal-body', 'data-popover-bounds': true }, formError, body),
    h('div', { class: 'modal-foot' }, cancel, submit),
  );
  const backdrop = h('div', { class: 'modal-backdrop' }, form);

  // Sin campos, el foco va a la acción principal; si borra o anula, a Cancelar, para que un Enter no la ejecute.
  function focusFirst() {
    (tabbable(form.querySelector('.modal-body'))[0] ?? (danger ? cancel : submit) ?? cancel).focus();
  }

  function hideBar(bar) {
    bar.hidden = true;
    focusFirst();
  }

  function requestClose() {
    if (busy) {
      if (onBusyCancel && !cancelling) {
        cancelling = true;
        cancel.textContent = 'Cancelando...';
        onBusyCancel();
      }
      return;
    }
    if (!dirty) {
      close();
      return;
    }
    confirmBar.hidden = true;
    discard.hidden = false;
    keepEditing.focus();
  }

  function close() {
    if (current !== api) return;
    moveToastsOut(toasts);
    backdrop.remove();
    document.removeEventListener('keydown', onKeys);
    current = null;
    for (const fn of closeListeners) fn();
    onClose?.();
    if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
  }

  // El foco no sale del modal con Tab ni con Shift+Tab.
  function onKeys(event) {
    // Va en burbujeo: un campo que maneja Enter y detiene el evento no pasa por esta espera.
    if (event.key === 'Enter' && holdMs && (event.repeat || Date.now() - openedAt < holdMs)) {
      event.preventDefault();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // Con la confirmación de la acción roja a la vista, Esc solo la quita.
      if (!confirmBar.hidden && !busy) hideBar(confirmBar);
      else requestClose();
    } else if (event.key === 'Tab') {
      trapTab(event, form);
    }
  }

  function setBusy(value) {
    busy = value;
    // Mientras guarda no responde a otro clic (RD-30). aria-disabled y no disabled: así el foco no se pierde.
    for (const button of [submit, confirmSubmit, onBusyCancel ? null : cancel]) {
      if (!button) continue;
      if (value) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
    for (const button of [submit, confirmSubmit]) if (button) button.textContent = value ? busyLabel : submitLabel;
  }

  async function runSubmit() {
    if (busy) return;
    api.setFormError('');
    setBusy(true);
    let keepOpen = true;
    try {
      keepOpen = (await onSubmit(api)) === false;
    } catch (error) {
      // Un ApiError ya trae el texto para la persona; lo demás va al log (RD-22, RD-35).
      if (error instanceof ApiError) {
        if (!cancelling) api.setFormError(error.message);
      } else {
        reportError(error);
        api.setFormError(UNEXPECTED_MESSAGE);
      }
    } finally {
      if (current === api) setBusy(false);
      if (cancelling) keepOpen = false;
    }
    // Si onSubmit marcó un campo y le dio el foco, el foco se queda ahí.
    if (!confirmBar.hidden) {
      const focusLost = confirmBar.contains(document.activeElement) || !form.contains(document.activeElement);
      confirmBar.hidden = true;
      if (focusLost) focusFirst();
    }
    if (!keepOpen) close();
  }

  const api = {
    root: form,
    close,
    focusFirst,
    setFormError(message) {
      formError.textContent = message ?? '';
      formError.hidden = !message;
    },
  };

  // Un modal sin Guardar solo muestra información: sus controles (como la paginación) no son cambios.
  form.addEventListener('input', () => {
    if (onSubmit) dirty = true;
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || !onSubmit) return;
    if (danger && confirmText) {
      // Los campos se revisan antes de pedir la confirmación: con uno mal, no se pregunta nada.
      if (check && !check()) {
        confirmBar.hidden = true;
        return;
      }
      discard.hidden = true;
      confirmBar.hidden = false;
      goBack.focus();
      return;
    }
    runSubmit();
  });
  // Solo un clic suelto cierra: el segundo de un doble clic cae afuera si la ventana se achicó con el primero.
  // preventDefault deja el foco donde lo puso close() o donde estaba, en vez de pasarlo al body.
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target !== backdrop) return;
    event.preventDefault();
    if (event.detail <= 1 && !dirty && !busy) close();
  });

  document.addEventListener('keydown', onKeys);
  document.body.append(backdrop);
  moveToastsInto(toasts);
  current = api;
  focusFirst();
  return api;
}

export const isModalOpen = () => current !== null;

// Al cerrarse la sesión, el modal abierto se cierra sin preguntar: lo escrito y no guardado se descarta.
export function closeOpenModal() {
  current?.close();
}

// Lleva el foco al primer control visible del modal abierto, como al abrirlo. Lo usa el recorrido guiado al soltar el foco.
export function focusOpenModal() {
  current?.focusFirst();
}

// Pregunta de sí o no, en lugar de confirm() (RD-20). Devuelve una promesa con true si se eligió la acción.
// Con danger el botón va en rojo; este modal ya es la confirmación, así que no pide otra.
export function confirmDialog({ title, message, confirmLabel, danger = false, holdMs = 0 }) {
  return new Promise((resolve) => {
    let accepted = false;
    const modal = openModal({
      title,
      size: 'sm',
      body: h('p', {}, message),
      submitLabel: confirmLabel,
      busyLabel: confirmLabel,
      danger,
      confirmText: null,
      holdMs,
      onSubmit: () => {
        accepted = true;
      },
      onClose: () => resolve(accepted),
    });
    if (!modal) resolve(false);
  });
}
