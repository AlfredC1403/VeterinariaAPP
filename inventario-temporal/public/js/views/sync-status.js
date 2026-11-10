import { append, h } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { KIND_LABELS } from '../shared/constants.js';
import { QUEUE_STATUS, queueCounts, syncStatusLabel } from '../shared/sync-queue.js';
import { queue, queueItems } from '../offline/sync.js';
import { dataTable, dateTime, qty } from './common.js';

const PANEL_PAGE_SIZE = 10;

// Botón de la barra superior con el estado de sincronización (RD-31). Se actualiza con cada cambio de la cola.
export function createSyncIndicator({ userId, onOpen }) {
  const text = h('span', {});
  const button = h(
    'button',
    { type: 'button', class: 'btn btn-small sync-status', onclick: onOpen, 'aria-haspopup': 'dialog' },
    h('span', { class: 'sync-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'visually-hidden' }, 'Estado de sincronización: '),
    text,
  );
  async function update() {
    const label = syncStatusLabel(queueCounts(await queueItems(), userId));
    text.textContent = label.text;
    button.dataset.tone = label.tone;
  }
  const unsubscribe = queue.subscribe(update);
  update();
  return { el: button, update, destroy: unsubscribe };
}

function statusChip(item) {
  return item.status === QUEUE_STATUS.error
    ? h('span', { class: 'chip chip-sync-error' }, 'Con error')
    : h('span', { class: 'chip chip-sync-pending' }, 'Pendiente');
}

function pluralOps(n) {
  return n === 1 ? '1 operación' : `${n} operaciones`;
}

export function openQueuePanel({ userId, isOffline, syncNow }) {
  const content = h('div', { class: 'stack' });
  let page = 1;
  let pageSize = PANEL_PAGE_SIZE;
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

  function actions(item) {
    if (item.status !== QUEUE_STATUS.error) return null;
    if (confirming === item.id) {
      return h(
        'div',
        { class: 'queue-confirm', role: 'group', 'aria-label': 'Confirmar descarte' },
        h('span', { class: 'small' }, `Descartar esta ${KIND_LABELS[item.kind].toLowerCase()}: no se va a subir.`),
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
                  if (await queue.discard(item.id)) toast(`${KIND_LABELS[item.kind]} descartada.`);
                }),
            },
            'Descartar',
          ),
        ]),
      );
    }
    return h(
      'div',
      { class: 'cell-actions' },
      h(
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
      ),
      h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => ((confirming = item.id), render()) }, 'Descartar'),
    );
  }

  async function render() {
    const all = await queueItems();
    const own = all.filter((item) => item.userId === userId);
    const counts = queueCounts(all, userId);
    const pages = Math.max(1, Math.ceil(own.length / pageSize));
    page = Math.min(page, pages);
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
          `${pluralOps(counts.failed)} con error: el servidor no las aceptó. Revisar el mensaje, corregir con una entrada o salida nueva si hace falta, y descartar o reintentar.`,
        ),
      );
    }
    if (counts.others) {
      notes.push(
        h(
          'p',
          { class: 'muted' },
          `Además hay ${pluralOps(counts.others)} de otro usuario guardadas en este navegador. Se suben cuando ese usuario vuelva a entrar en este equipo.`,
        ),
      );
    }
    const list = own.length
      ? [
          dataTable({
            caption: 'Operaciones sin subir',
            rows: own.slice((page - 1) * pageSize, page * pageSize),
            rowClass: (item) => (item.status === QUEUE_STATUS.error ? 'row-error' : ''),
            columns: [
              { label: 'Tipo', render: (item) => h('span', { class: 'cell-title' }, KIND_LABELS[item.kind]) },
              { label: 'Producto', render: (item) => item.summary.productName },
              { label: 'Cantidad', num: true, render: (item) => qty(item.summary.quantity, item.summary.unit) },
              { label: 'Registrada', render: (item) => h('span', { class: 'nowrap' }, dateTime(item.recordedAt)) },
              { label: 'Estado', render: statusChip },
              { label: 'Mensaje', render: (item) => item.error ?? '' },
              { label: 'Acciones', render: actions },
            ],
          }),
          own.length > PANEL_PAGE_SIZE
            ? pagination({
                total: own.length,
                page,
                pageSize,
                pages,
                onChange: (changes) => {
                  ({ page, pageSize } = changes);
                  render();
                },
              })
            : null,
        ]
      : [emptyState('No hay operaciones sin subir. Todo lo registrado en este equipo ya está en el servidor.')];
    content.replaceChildren();
    append(content, [
      notes,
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
  render();
  if (!openModal({ title: 'Operaciones sin subir', size: 'lg', body: content, onClose: unsubscribe })) unsubscribe();
}
