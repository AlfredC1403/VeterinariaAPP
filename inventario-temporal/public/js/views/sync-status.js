import { append, h } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState } from '../ui/states.js';
import { dismissToast, toast } from '../ui/toast.js';
import { DEFAULT_PAGE_SIZE, KIND_LABELS } from '../shared/constants.js';
import { QUEUE_STATUS, queueCounts, syncStatusLabel } from '../shared/sync-queue.js';
import { queue, queueItems } from '../offline/sync.js';
import { dataTable, dateTime, qty } from './common.js';

let panelOpen = false;

// Con la lista abierta, los cambios se ven en ella y no hace falta un aviso aparte.
export function isQueuePanelOpen() {
  return panelOpen;
}

// Botón de la barra superior con el estado de sincronización (RD-31). Se actualiza con cada cambio de la cola.
// hideWhenEmpty: para quien no registra, solo aparece si quedó algo suyo sin subir.
export function createSyncIndicator({ userId, onOpen, hideWhenEmpty = false }) {
  const text = h('span', {});
  const button = h(
    'button',
    { type: 'button', class: 'btn btn-small sync-status', onclick: onOpen, 'aria-haspopup': 'dialog' },
    h('span', { class: 'sync-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'visually-hidden' }, 'Estado de sincronización: '),
    text,
  );
  async function update() {
    const counts = queueCounts(await queueItems(), userId);
    const label = syncStatusLabel(counts);
    button.hidden = hideWhenEmpty && !counts.pending && !counts.failed;
    text.textContent = label.text;
    button.dataset.tone = label.tone;
  }
  const unsubscribe = queue.subscribe(update);
  update();
  return { el: button, destroy: unsubscribe };
}

function statusChip(item) {
  return item.status === QUEUE_STATUS.error
    ? h('span', { class: 'chip chip-sync-error' }, 'Con error')
    : h('span', { class: 'chip chip-sync-pending' }, 'Pendiente');
}

function pluralOps(n) {
  return n === 1 ? '1 operación' : `${n} operaciones`;
}

// canDiscardOthers: el superadmin puede descartar lo de un usuario que ya no va a volver a entrar.
export function openQueuePanel({ userId, isOffline, syncNow, canDiscardOthers }) {
  const content = h('div', { class: 'stack' });
  let page = 1;
  let pageSize = DEFAULT_PAGE_SIZE;
  let confirming = null;
  let busy = false;

  async function act(work) {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch {
      toast('No se pudo cambiar la lista guardada en este navegador. Recargar la página y volver a intentar.', { type: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  function confirmDiscard(item, own) {
    const kind = KIND_LABELS[item.kind].toLowerCase();
    return h(
      'div',
      { class: 'queue-confirm', role: 'group', 'aria-label': 'Confirmar descarte' },
      h(
        'span',
        { class: 'small' },
        own ? `Descartar esta ${kind}: no se va a subir.` : `Descartar esta ${kind} de ${item.summary.userName}: no se va a subir.`,
      ),
      h('div', { class: 'cell-actions' }, [
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => ((confirming = null), render()) }, 'Cancelar'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-danger',
            onclick: () =>
              act(async () => {
                confirming = null;
                if (await queue.discard(item.id, { includePending: !own })) toast(`${KIND_LABELS[item.kind]} descartada.`);
              }),
          },
          'Descartar',
        ),
      ]),
    );
  }

  function actions(item) {
    const own = item.userId === userId;
    if (own ? item.status !== QUEUE_STATUS.error : !canDiscardOthers) return null;
    if (confirming === item.id) return confirmDiscard(item, own);
    const retry =
      own && item.retryable
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              onclick: () =>
                act(async () => {
                  await queue.retry(item.id);
                  syncNow();
                }),
            },
            'Reintentar',
          )
        : null;
    return h(
      'div',
      { class: 'cell-actions' },
      retry,
      h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => ((confirming = item.id), render()) }, 'Descartar'),
    );
  }

  function notesFor(counts) {
    const notes = [];
    if (counts.pending) {
      notes.push(
        h(
          'p',
          {},
          isOffline()
            ? `${pluralOps(counts.pending)} sin subir. Se suben solas al volver internet.`
            : `${pluralOps(counts.pending)} sin subir. Se suben solas en unos segundos.`,
        ),
      );
    }
    if (counts.failed) {
      notes.push(
        h(
          'p',
          { class: 'form-notice' },
          `${pluralOps(counts.failed)} con error: el servidor no ${counts.failed === 1 ? 'la' : 'las'} aceptó. Revisar el mensaje de cada una. Si tiene Reintentar, usar ese botón en vez de registrarla de nuevo, para que no quede repetida; si no lo tiene, corregir con una entrada o salida nueva si hace falta.`,
        ),
      );
    }
    if (counts.others) {
      notes.push(
        h(
          'p',
          { class: 'muted' },
          `${pluralOps(counts.others)} de otro usuario: se suben cuando ese usuario vuelva a entrar en este equipo.${canDiscardOthers ? ' Si no va a volver, se pueden descartar.' : ''}`,
        ),
      );
    }
    return notes;
  }

  async function render() {
    const all = await queueItems();
    // Primero lo del usuario con sesión; después lo de los demás.
    const items = [...all.filter((item) => item.userId === userId), ...all.filter((item) => item.userId !== userId)];
    const counts = queueCounts(all, userId);
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    page = Math.min(page, pages);
    const columns = [
      { label: 'Tipo', render: (item) => h('span', { class: 'cell-title' }, KIND_LABELS[item.kind]) },
      { label: 'Producto', className: 'cell-wrap', render: (item) => item.summary.productName },
      { label: 'Cantidad', num: true, render: (item) => qty(item.summary.quantity, item.summary.unit) },
      {
        label: 'Registrada',
        render: (item) =>
          h(
            'div',
            {},
            h('span', { class: 'nowrap' }, dateTime(item.recordedAt)),
            item.body.operationDate ? h('div', { class: 'muted small nowrap' }, `Fecha de la operación ${item.body.operationDate}`) : null,
          ),
      },
      counts.others ? { label: 'Usuario', render: (item) => item.summary.userName } : null,
      { label: 'Estado', render: statusChip },
      counts.failed ? { label: 'Mensaje', className: 'cell-wrap', render: (item) => item.error } : null,
      counts.failed || (counts.others && canDiscardOthers) ? { label: 'Acciones', render: actions } : null,
    ].filter(Boolean);
    const list = items.length
      ? [
          h(
            'div',
            { class: 'queue-list' },
            dataTable({
              caption: 'Operaciones sin subir',
              rows: items.slice((page - 1) * pageSize, page * pageSize),
              rowClass: (item) => (item.status === QUEUE_STATUS.error ? 'row-error' : ''),
              columns,
            }),
          ),
          pagination({
            total: items.length,
            page,
            pageSize,
            pages,
            onChange: (changes) => {
              ({ page, pageSize } = changes);
              render();
            },
          }),
        ]
      : [emptyState('No hay operaciones sin subir. Todo lo registrado en este equipo ya está en el servidor.')];
    content.replaceChildren();
    append(content, [
      notesFor(counts),
      list,
      counts.pending && !isOffline() ? h('button', { type: 'button', class: 'btn', onclick: () => syncNow() }, 'Subir ahora') : null,
      h(
        'p',
        { class: 'muted small' },
        'Lo que falta subir está guardado solo en este navegador. Si se borran los datos del navegador o se cambia de equipo antes de que se suba, se pierde.',
      ),
    ]);
  }

  const unsubscribe = queue.subscribe(render);
  const close = () => {
    panelOpen = false;
    unsubscribe();
  };
  dismissToast('sync');
  render();
  if (openModal({ title: 'Operaciones sin subir', size: 'lg', body: content, onClose: close })) panelOpen = true;
  else unsubscribe();
}
