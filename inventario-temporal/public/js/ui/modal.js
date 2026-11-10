import { h, uid } from './dom.js';

let current = null;

export function isModalOpen() {
  return current !== null;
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
  cancelLabel = 'Cancelar',
  initialFocus,
}) {
  if (current) return null;
  const titleId = uid('modal-title');
  let dirty = false;
  let busy = false;
  const previousFocus = document.activeElement;

  const formError = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const submit = onSubmit ? h('button', { type: 'submit', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, submitLabel) : null;
  const cancel = h('button', { type: 'button', class: 'btn', onclick: () => requestClose() }, onSubmit ? cancelLabel : 'Cerrar');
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
    { class: `modal modal-${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, novalidate: true },
    h('div', { class: 'modal-head' }, h('h2', { id: titleId }, title)),
    discard,
    h('div', { class: 'modal-body stack' }, formError, body),
    h('div', { class: 'modal-foot' }, cancel, submit),
  );
  const backdrop = h('div', { class: 'modal-backdrop' }, form);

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
    backdrop.remove();
    document.removeEventListener('keydown', onKeys);
    current = null;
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
    markDirty() {
      dirty = true;
    },
    setFormError(message) {
      formError.textContent = message ?? '';
      formError.hidden = !message;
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

  form.addEventListener('input', () => {
    dirty = true;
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
  current = api;
  (initialFocus ?? form.querySelector('.modal-body ' + FOCUSABLE) ?? cancel).focus();
  return api;
}

// Confirmación con la acción principal a la derecha; en rojo si borra o anula.
export function confirmDialog({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const modal = openModal({
      title,
      size: 'sm',
      body: h('p', {}, message),
      submitLabel: confirmLabel,
      busyLabel: confirmLabel,
      danger,
      onSubmit: () => {
        confirmed = true;
      },
    });
    if (!modal) return resolve(false);
    const observer = new MutationObserver(() => {
      if (!document.body.contains(modal.root)) {
        observer.disconnect();
        resolve(confirmed);
      }
    });
    observer.observe(document.body, { childList: true });
  });
}
