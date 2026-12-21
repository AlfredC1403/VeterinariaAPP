// Existencia, lotes, ajuste e historial (kardex) de un producto, dentro de su página (plan, Fase 4).
import { h } from '../ui/dom.js';
import { dateTimeCell } from '../ui/cells.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { createRadioGroup } from '../ui/radio.js';
import { createDatePicker } from '../ui/datepicker.js';
import { openFormModal } from '../ui/form.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { rowActions, rowButton } from '../ui/row-actions.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { DEFAULT_PAGE_SIZE } from '../shared/pagination.js';
import { formatDate, formatDateTime, formatMoney, formatQuantity, formatQuantityWithUnit, pluralUnit } from '../shared/format.js';
import { parseQuantity } from '../shared/quantity.js';
import { can } from '../shared/permissions.js';
import {
  ADJUSTMENT_REASONS,
  ALREADY_VOIDED,
  DIRECTIONS,
  expiryDateProblem,
  IN_ONLY_COUNT,
  NO_EXPIRY,
  NOTE_MAX,
  noteProblem,
  OPERATION_LABELS,
  OUT_ONLY_REASONS,
  voidReasonProblem,
} from '../shared/inventory.js';
import { expiryChip, stockChip } from './inventory.js';

const FEFO_LOT = 'fefo';
const NEW_LOT = 'new';

const lotName = (expiresOn) => expiresOn ?? NO_EXPIRY;

function lotsTable(stock) {
  const rows = stock.lots.map((lot) =>
    h(
      'tr',
      {},
      h('td', {}, lot.expiresOn ? expiryChip(lot.expiryStatus, lot.expiresOn, lot.daysLeft) : expiryChip('none')),
      h('td', { class: 'nowrap' }, formatDate(lot.createdAt)),
      h('td', { class: 'num cell-wrap' }, formatQuantityWithUnit(lot.stockMilli, stock.unitName)),
    ),
  );
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      {},
      h('caption', { class: 'visually-hidden' }, 'Lotes con existencia'),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Vencimiento'),
          h('th', { scope: 'col' }, 'Entró'),
          h('th', { scope: 'col', class: 'num' }, 'Existencia'),
        ),
      ),
      h('tbody', {}, rows),
    ),
  );
}

// Panel de existencia: el total, sus alertas, los lotes (primero el que vence antes) y las acciones.
export function stockPanel(stock, { user, onAdjust }) {
  const entryAllowed = can(user, 'inventory.entry') && stock.active;
  const adjustAllowed = can(user, 'inventory.adjust');
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'product-stock' },
    h(
      'div',
      { class: 'panel-head' },
      h('h2', { id: 'product-stock', tabindex: '-1' }, 'Existencia'),
      h(
        'div',
        { class: 'actions' },
        adjustAllowed
          ? h('button', { type: 'button', class: 'btn btn-small', 'data-focus': 'adjust', onclick: onAdjust }, 'Ajustar inventario')
          : null,
        entryAllowed ? h('a', { href: `#/entrada/${stock.id}`, class: 'btn btn-small btn-primary' }, 'Registrar mercadería') : null,
      ),
    ),
    h(
      'p',
      { class: 'chips' },
      h('span', { class: 'stock-figure' }, formatQuantityWithUnit(stock.stockMilli, stock.unitName)),
      stockChip(stock),
    ),
    stock.lots.length
      ? [h('p', { class: 'muted small' }, 'Se vende primero el lote que vence antes.'), lotsTable(stock)]
      : h(
          'p',
          { class: 'muted' },
          entryAllowed ? 'Sin existencia. Registrar la mercadería que llegue para que aparezca aquí.' : 'Sin existencia.',
        ),
  );
}

// Un lote en una lista: su vencimiento, cuánto tiene y cuándo entró, porque dos entradas pueden vencer el mismo día.
const lotOption = (lot, unitName) => ({
  value: lot.id,
  label: lotName(lot.expiresOn),
  detail: `${formatQuantityWithUnit(lot.stockMilli, unitName)} · entró el ${formatDate(lot.createdAt)}`,
});

// Ajuste con motivo: resta del lote que vence primero o del elegido (Vencido, solo de los vencidos); el conteo también
// suma, a un lote que tiene existencia o a uno nuevo con su fecha.
export function openAdjustModal(stock, done) {
  const plural = pluralUnit(stock.unitName);
  const lots = stock.lots.map((l) => lotOption(l, stock.unitName));
  const expiredLots = stock.lots.filter((l) => l.expiryStatus === 'expired').map((l) => lotOption(l, stock.unitName));
  const expiredStock = stock.lots.filter((l) => l.expiryStatus === 'expired').reduce((sum, l) => sum + l.stockMilli, 0);
  const direction = createRadioGroup({
    label: 'El ajuste',
    options: Object.entries(DIRECTIONS).map(([value, label]) => ({ value, label })),
    value: 'out',
  });
  const reason = createSelect({
    ariaLabel: 'Motivo',
    placeholder: 'Seleccionar el motivo',
    options: Object.entries(ADJUSTMENT_REASONS).map(([value, label]) => ({ value, label })),
  });
  const firstOut = { value: FEFO_LOT, label: 'El que vence primero' };
  const firstExpired = { value: FEFO_LOT, label: 'Los vencidos, primero el que venció antes' };
  const lotOut = createSelect({ ariaLabel: 'Lote del que sale', options: [firstOut, ...lots], value: FEFO_LOT });
  const lotIn = createSelect({
    ariaLabel: 'Lote al que se suma',
    options: [{ value: NEW_LOT, label: 'Lote nuevo' }, ...lots],
    value: NEW_LOT,
  });
  const expires = createDatePicker({ label: 'Vencimiento del lote nuevo' });
  const quantityOf = (text) => parseQuantity(text, { allowFraction: stock.allowsFraction });
  const id = crypto.randomUUID();

  // Cuánto se puede restar de lo elegido y el aviso si no alcanza, el mismo de la capa de datos.
  function outLimit(all) {
    if (all.lotOut !== FEFO_LOT) {
      const from = stock.lots.find((l) => l.id === all.lotOut)?.stockMilli ?? 0;
      return { from, text: (q) => `Ese lote solo tiene ${q}. Escribir esa cantidad o menos.` };
    }
    if (all.reason === 'expired') {
      return {
        from: expiredStock,
        text: (q) => `Los lotes vencidos solo tienen ${q}. Escribir esa cantidad o menos, o elegir el lote.`,
        expired: true,
      };
    }
    return { from: stock.stockMilli, text: (q) => `Solo hay ${q} en existencia. Escribir esa cantidad o menos.` };
  }

  openFormModal({
    title: `Ajustar inventario: ${stock.name}`,
    size: 'md',
    submitLabel: 'Registrar ajuste',
    intro: 'La existencia no se edita: el ajuste queda en el historial con su motivo y se puede anular.',
    defs: [
      { name: 'direction', plain: true, control: direction },
      {
        name: 'reason',
        label: 'Motivo',
        control: reason,
        check: (v, all) => {
          if (!v) return 'Seleccionar el motivo del ajuste.';
          return all.direction === 'in' && OUT_ONLY_REASONS.includes(v) ? IN_ONLY_COUNT : '';
        },
      },
      {
        name: 'quantityMilli',
        label: `Cantidad, en ${plural}`,
        input: textInput({ inputmode: 'decimal', maxlength: 18 }),
        hint: stock.allowsFraction ? 'Admite hasta 3 decimales.' : 'En número entero.',
        check: (v, all) => {
          const parsed = quantityOf(v);
          if (!parsed.ok) return parsed.error;
          if (all.direction !== 'out') return '';
          const limit = outLimit(all);
          if (parsed.value <= limit.from) return '';
          if (!limit.from) {
            return limit.expired
              ? 'Este producto no tiene lotes vencidos. Elegir el lote de donde sale o cambiar el motivo.'
              : 'Este producto no tiene existencia para restar.';
          }
          return limit.text(formatQuantityWithUnit(limit.from, stock.unitName));
        },
      },
      { name: 'lotOut', label: 'Lote del que sale', control: lotOut },
      {
        name: 'lotIn',
        label: 'Lote al que se suma',
        control: lotIn,
        hint: 'Un lote nuevo entra con el costo actual del producto.',
      },
      {
        name: 'expiresOn',
        label: 'Vencimiento del lote nuevo',
        control: expires,
        hint: 'Puede ser una fecha pasada.',
        check: (v) => expires.error() || expiryDateProblem(v, { today: stock.today, allowPast: true }),
      },
      {
        name: 'note',
        label: 'Nota (opcional)',
        input: textInput({ maxlength: NOTE_MAX + 10 }),
        hint: 'Por ejemplo: se mojaron dos sacos.',
        check: noteProblem,
      },
    ],
    onReady: (fields) => {
      const sync = () => {
        const out = direction.value === 'out';
        fields.show('lotOut', out && stock.lots.length > 0);
        fields.show('lotIn', !out && stock.lots.length > 0);
        fields.show('expiresOn', !out && stock.tracksExpiry && lotIn.value === NEW_LOT);
        // Con Vencido solo se eligen lotes vencidos.
        const expired = reason.value === 'expired';
        lotOut.setOptions(expired ? [firstExpired, ...expiredLots] : [firstOut, ...lots]);
        if (lotOut.value === null) lotOut.setValue(FEFO_LOT);
      };
      for (const control of [direction, reason, lotIn]) control.el.addEventListener('input', sync);
      sync();
    },
    send: (v) => {
      const out = v.direction === 'out';
      const lotId = out ? v.lotOut : v.lotIn;
      const chosen = lotId !== FEFO_LOT && lotId !== NEW_LOT && lotId !== null ? lotId : null;
      // El aviso de un lote de la capa de datos va junto a la lista de lotes que se ve.
      const lotField = out ? 'lotOut' : 'lotIn';
      return call('inventory.adjust', {
        id,
        itemId: stock.id,
        direction: v.direction,
        reason: v.reason,
        quantityMilli: quantityOf(v.quantityMilli).value,
        lotId: chosen,
        expiresOn: !out && chosen === null && stock.tracksExpiry ? v.expiresOn : null,
        note: v.note,
      }).catch((error) => {
        if (error instanceof ApiError && error.field === 'lotId') error.field = lotField;
        throw error;
      });
    },
    done,
  });
}

// onStale: otra persona ya la anuló; el historial de atrás se vuelve a pedir y el aviso queda en el modal.
function openVoidModal(row, unitName, { done, onStale }) {
  const id = crypto.randomUUID();
  openFormModal({
    title: 'Anular operación',
    size: 'sm',
    danger: true,
    submitLabel: 'Anular',
    intro: `${OPERATION_LABELS[row.kind]} del ${formatDateTime(row.createdAt)}: ${formatQuantityWithUnit(row.qtyMilli, unitName)}. Lo que movió vuelve a sus lotes, y la operación y su anulación quedan en el historial.`,
    defs: [
      {
        name: 'reason',
        label: 'Motivo de la anulación',
        input: textInput({ maxlength: NOTE_MAX + 10 }),
        check: voidReasonProblem,
      },
    ],
    send: (v) =>
      call('inventory.void', { id, operationId: row.id, reason: v.reason }).catch((error) => {
        if (error instanceof ApiError && error.message === ALREADY_VOIDED) onStale();
        throw error;
      }),
    done,
  });
}

// "Ajuste: Dañado", "Entrada de mercadería: 2 × Saco de 100 libras a L 800.00".
function operationText(row, unitName) {
  if (row.kind === 'adjustment') return `${OPERATION_LABELS.adjustment}: ${ADJUSTMENT_REASONS[row.reason]}`;
  if (row.kind === 'entry') {
    const asTyped = row.enteredUnitName === unitName ? '' : `${formatQuantity(row.enteredQtyMilli)} × ${row.enteredUnitName}, `;
    return `${OPERATION_LABELS.entry}: ${asTyped}${formatMoney(row.unitCostCents)} por ${row.enteredUnitName.toLowerCase()}`;
  }
  return OPERATION_LABELS[row.kind] ?? row.kind;
}

// En el historial la unidad se dice una vez arriba de la tabla: repetida en cada celda, la tabla no cabía.
const lotsText = (row) => row.lots.map((l) => `${lotName(l.expiresOn)}: ${formatQuantity(l.qtyMilli)}`).join(', ');

// Historial del producto, del más reciente al más antiguo, con su propia paginación (RD-18).
export function createHistory({ user, itemId, unitName, active, onVoided }) {
  const voidAllowed = can(user, 'inventory.void');
  const entryAllowed = can(user, 'inventory.entry') && active;
  let state = { page: 1, pageSize: DEFAULT_PAGE_SIZE };
  let token = 0;
  const results = h('div', { class: 'list-results' });

  async function reload(patch = {}) {
    state = { ...state, ...patch };
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState('Cargando el historial...'));
    try {
      const data = await call('inventory.kardex', { itemId, ...state });
      if (mine !== token) return;
      state.page = data.page;
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  function draw(data) {
    if (data.total === 0) {
      const action = entryAllowed ? h('a', { href: `#/entrada/${itemId}`, class: 'btn btn-primary' }, 'Registrar mercadería') : null;
      results.replaceChildren(emptyState({ message: 'Todavía no hay entradas ni ajustes de este producto.', action }));
      return;
    }
    const rows = data.rows.map((row) => {
      const detail = [h('span', {}, operationText(row, unitName))];
      if (row.note && row.kind !== 'void') detail.push(h('span', { class: 'void-note' }, ` (${row.note})`));
      if (row.kind === 'void') detail.push(h('div', { class: 'void-note' }, `Motivo: ${row.note}`));
      if (row.voided)
        detail.push(h('div', { class: 'void-note' }, `Anulada el ${formatDateTime(row.voidedAt)}. Motivo: ${row.voidReason}`));
      return h(
        'tr',
        { class: row.voided ? 'is-voided' : null },
        dateTimeCell(row.createdAt),
        h('td', {}, detail),
        h('td', { class: 'num' }, formatQuantity(row.qtyMilli)),
        h('td', {}, lotsText(row)),
        h('td', { class: 'num' }, formatQuantity(row.balanceMilli)),
        h('td', {}, row.userName),
        voidAllowed
          ? h(
              'td',
              {},
              row.voidable
                ? rowActions(row.id, [
                    rowButton(
                      'Anular',
                      `${OPERATION_LABELS[row.kind]} del ${formatDateTime(row.createdAt)}`,
                      () => openVoidModal(row, unitName, { done: onVoided, onStale: () => reload() }),
                      {
                        danger: true,
                      },
                    ),
                  ])
                : null,
            )
          : null,
      );
    });
    const headers = ['Fecha', 'Operación', 'Cantidad', 'Lotes', 'Saldo', 'Persona', voidAllowed ? 'Acciones' : null].filter(Boolean);
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, `Historial del producto, en ${pluralUnit(unitName)}`),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              headers.map((t) => h('th', { scope: 'col', class: ['Cantidad', 'Saldo'].includes(t) ? 'num' : null }, t)),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  const el = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'product-history' },
    h('h2', { id: 'product-history', tabindex: '-1' }, 'Historial'),
    h(
      'p',
      { class: 'muted small' },
      'Cada entrada, ajuste y anulación, con el saldo después de cada uno. Nada se borra: un error se corrige anulando.',
      ` Cantidades, lotes y saldo en ${pluralUnit(unitName)}.`,
    ),
    results,
  );
  return { el, reload };
}
