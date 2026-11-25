import { h, uid } from './dom.js';
import { moveToastsInto, moveToastsOut } from './toast.js';

let current = null;

export function isModalOpen() {
  return current !== null;
}

// Si la sesión vence con un formulario abierto, el formulario se oculta con lo escrito
// mientras se vuelve a entrar. Devuelve true si había uno.
export function suspendModal() {
  current?.suspend();
  return current !== null;
}

export function resumeModal(message) {
  current?.resume(message);
}

export function discardModal() {
  current?.close();
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([hidden]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Modal con tamaño según contenido (RD-16) y comportamiento de RD-17: no se cierra
// con clic afuera si hay datos escritos, Esc o Cancelar piden confirmación, y no
// se abre uno encima de otro.
export function openModal({
  title,
  size = 'md',
  body,
  submitLabel = 'Guardar',
  busyLabel = 'Guardando...',
  danger = false,
  onSubmit,
  onClose,
}) {
  if (current) return null;
  const titleId = uid('modal-title');
  let dirty = false;
  let busy = false;
  const previousFocus = document.activeElement;

  const formError = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const toasts = h('div', { class: 'modal-toasts', role: 'status', 'aria-live': 'polite' });
  const submit = onSubmit ? h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, submitLabel) : null;
  const cancel = h('button', { type: 'button', class: 'btn', onclick: () => requestClose() }, onSubmit ? 'Cancelar' : 'Cerrar');
  const keepEditing = h('button', { type: 'button', class: 'btn btn-small', onclick: () => hideDiscard() }, 'Seguir editando');
  const discard = h(
    'div',
    { class: 'modal-discard', role: 'alert', hidden: true },
    h('span', {}, 'Hay cambios sin guardar.'),
    h(
      'div',
      { class: 'actions' },
      keepEditing,
      h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => close() }, 'Descartar cambios'),
    ),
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
    // El contenido es lo que se desplaza: los desplegables se abren dentro de él para no quedar cortados.
    h('div', { class: 'modal-body stack', 'data-popover-bounds': true }, formError, body),
    h('div', { class: 'modal-foot' }, cancel, submit),
  );
  const backdrop = h('div', { class: 'modal-backdrop' }, form);

  function focusFirst() {
    (form.querySelector('.modal-body ' + FOCUSABLE) ?? cancel).focus();
  }

  function hideDiscard() {
    discard.hidden = true;
  }

  function requestClose() {
    if (busy) return;
    if (dirty) {
      discard.hidden = false;
      keepEditing.focus();
    } else {
      close();
    }
  }

  function close() {
    if (!current) return;
    moveToastsOut(toasts);
    backdrop.remove();
    document.removeEventListener('keydown', onKeys);
    current = null;
    onClose?.();
    if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
  }

  function onKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
    } else if (event.key === 'Tab') {
      const items = [...form.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const api = {
    root: form,
    close,
    setFormError(message) {
      formError.textContent = message ?? '';
      formError.hidden = !message;
      // El error va arriba del contenido: si se había bajado, se sube para que se lea.
      if (message) formError.scrollIntoView?.({ block: 'nearest' });
    },
    suspend() {
      backdrop.hidden = true;
      document.removeEventListener('keydown', onKeys);
    },
    resume(message) {
      backdrop.hidden = false;
      document.addEventListener('keydown', onKeys);
      hideDiscard();
      api.setFormError(message);
      focusFirst();
    },
    setBusy(value) {
      busy = value;
      if (submit) {
        submit.disabled = value;
        submit.textContent = value ? busyLabel : submitLabel;
      }
      cancel.disabled = value;
    },
  };

  // Un modal sin Guardar solo muestra información: sus controles (como la paginación) no son cambios.
  form.addEventListener('input', () => {
    if (onSubmit) dirty = true;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !onSubmit) return;
    api.setFormError('');
    api.setBusy(true);
    let keepOpen = true;
    try {
      keepOpen = (await onSubmit(api)) === false;
    } finally {
      if (current) api.setBusy(false);
    }
    if (!keepOpen) close();
  });
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop && !dirty && !busy) close();
  });

  document.addEventListener('keydown', onKeys);
  document.body.append(backdrop);
  moveToastsInto(toasts);
  current = api;
  focusFirst();
  return api;
}
