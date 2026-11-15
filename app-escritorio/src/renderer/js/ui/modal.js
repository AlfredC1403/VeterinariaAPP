import { h, uid } from './dom.js';
import { moveToastsInto, moveToastsOut } from './toast.js';

const SIZES = ['sm', 'md', 'lg'];
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]):not([hidden]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DANGER_CONFIRM = 'Esta acción no se puede deshacer.';

let current = null;

// Modal con tamaño según su contenido (RD-16): sm informativo, confirmación o hasta 2 campos; md de 3 a 6; lg más de 6,
// tablas o varias secciones. Cumple RD-17: con datos escritos no se cierra con clic afuera, Esc o Cancelar piden
// confirmar, no se abre uno encima de otro (devuelve null) y la acción principal va a la derecha.
// Con danger el botón va en rojo y, antes de ejecutar, pide confirmar con confirmText.
// onSubmit recibe el modal; si devuelve false el modal queda abierto (por ejemplo, para mostrar un error).
export function openModal({
  title,
  size,
  body,
  submitLabel = 'Guardar',
  busyLabel = 'Guardando...',
  danger = false,
  confirmText = DANGER_CONFIRM,
  onSubmit,
  onClose,
}) {
  if (!SIZES.includes(size)) throw new Error(`Tamaño de modal desconocido: ${size}`);
  if (current) return null;
  const titleId = uid('modal-title');
  let dirty = false;
  let busy = false;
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
  const goBack = h('button', { type: 'button', class: 'btn btn-small', onclick: () => hideBar(confirmBar) }, 'Volver');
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
      'data-popover-bounds': true,
    },
    h('div', { class: 'modal-head' }, h('h2', { id: titleId }, title)),
    toasts,
    discard,
    confirmBar,
    h('div', { class: 'modal-body' }, formError, body),
    h('div', { class: 'modal-foot' }, cancel, submit),
  );
  const backdrop = h('div', { class: 'modal-backdrop' }, form);

  // Sin campos, el foco va a la acción principal; si borra o anula, a Cancelar, para que un Enter no la ejecute.
  function focusFirst() {
    (form.querySelector(`.modal-body :is(${FOCUSABLE})`) ?? (danger ? cancel : submit) ?? cancel).focus();
  }

  function hideBar(bar) {
    bar.hidden = true;
    focusFirst();
  }

  function requestClose() {
    if (busy) return;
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
    onClose?.();
    if (previousFocus && document.contains(previousFocus)) previousFocus.focus();
  }

  // El foco no sale del modal con Tab ni con Shift+Tab.
  function onKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
    } else if (event.key === 'Tab') {
      const items = [...form.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!form.contains(document.activeElement)) {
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
  }

  function setBusy(value) {
    busy = value;
    // Desactivado mientras guarda: un doble clic no guarda dos veces (RD-30).
    for (const button of [submit, confirmSubmit]) {
      if (!button) continue;
      button.disabled = value;
      button.textContent = value ? busyLabel : submitLabel;
    }
    cancel.disabled = value;
  }

  async function runSubmit() {
    if (busy) return;
    api.setFormError('');
    setBusy(true);
    let keepOpen = true;
    try {
      keepOpen = (await onSubmit(api)) === false;
    } finally {
      if (current === api) setBusy(false);
    }
    confirmBar.hidden = true;
    if (!keepOpen) close();
  }

  const api = {
    root: form,
    close,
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
      discard.hidden = true;
      confirmBar.hidden = false;
      goBack.focus();
      return;
    }
    runSubmit();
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

// Pregunta de sí o no, en lugar de confirm() (RD-20). Devuelve una promesa con true si se eligió la acción.
// Con danger el botón va en rojo; este modal ya es la confirmación, así que no pide otra.
export function confirmDialog({ title, message, confirmLabel, danger = false }) {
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
      onSubmit: () => {
        accepted = true;
      },
      onClose: () => resolve(accepted),
    });
    if (!modal) resolve(false);
  });
}
