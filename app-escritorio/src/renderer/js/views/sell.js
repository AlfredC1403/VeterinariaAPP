// Vender: buscar, agregar, cambiar cantidad y precio, descuentos y cobro, todo con teclado (RD-24, plan Fase 5).
import { h, uid } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { createSearchBox } from '../ui/search-box.js';
import { createRadioGroup } from '../ui/radio.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { emptyState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { attentionChanged } from '../ui/attention.js';
import { ApiError, call } from '../api.js';
import { formatMoney, formatQuantityWithUnit, quantityToPlain, todayLocal } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { parseQuantity } from '../shared/quantity.js';
import {
  baseQuantity,
  computeSale,
  DISCOUNT_KINDS,
  formatRate,
  METHOD_ORDER,
  parseRate,
  PAYMENT_METHODS,
  SALE_LINES_MAX,
} from '../shared/sales.js';
import { createPaymentsEditor } from './payments.js';

const BASE = 'base';
export const SALE_SHORTCUTS = [
  ['F2', 'Buscar producto o servicio'],
  ['F4', 'Cambiar la cantidad de la última línea'],
  ['F6', 'Descuento al total'],
  ['F8', 'Cobrar'],
  ['Ctrl+Supr', 'Quitar la línea donde está el cursor, o la última'],
  ['Alt+1', 'En el cobro: monto en efectivo'],
  ['Alt+2', 'En el cobro: monto por transferencia'],
  ['Alt+3', 'En el cobro: monto con tarjeta'],
  ['Enter', 'En el cobro: confirmar'],
];
const LINES_FULL = `La venta ya tiene ${SALE_LINES_MAX} líneas. Cobrar esta venta y registrar el resto en otra.`;

// La venta en curso sobrevive a ir a otra pantalla y volver; se descarta al cerrar la sesión.
let draft = null;

export function clearSaleDraft() {
  draft = null;
}

function newDraft() {
  return { id: crypto.randomUUID(), lines: [], totalDiscount: null };
}

const unitOf = (line) => (line.unit === BASE ? null : line.item.saleUnits.find((u) => u.id === line.unit));
// Un producto sin fracción se vende por cantidades enteras, también en sus otras formas de venta.
const allowsFraction = (line) => line.item.kind === 'product' && line.item.allowsFraction;

function parseLine(line) {
  const qty = parseQuantity(line.qtyText, { allowFraction: allowsFraction(line) });
  let qtyError = qty.ok ? '' : qty.error;
  if (qty.ok && line.item.kind === 'product' && baseQuantity(qty.value, unitOf(line)?.factorMilli ?? 1000) === null) {
    qtyError = `En ${line.item.unitName} quedaría con más de 3 decimales. Escribir otra cantidad.`;
  }
  let priceCents = unitOf(line)?.priceCents ?? line.item.priceCents;
  let priceError = '';
  if (line.item.kind === 'service') {
    const price = parseMoney(line.priceText);
    if (!price.ok) priceError = price.error;
    else if (price.value === 0) priceError = 'El precio tiene que ser mayor que 0.';
    else priceCents = price.value;
  }
  return { qtyMilli: qtyError ? null : qty.value, qtyError, priceCents, priceError };
}

function linePayload(line) {
  const parsed = parseLine(line);
  return {
    itemId: line.item.id,
    saleUnitId: line.unit === BASE ? null : line.unit,
    quantityMilli: parsed.qtyMilli,
    priceCents: parsed.priceCents,
    discount: line.discount,
  };
}

// Cuentas de la pantalla: una línea con un dato mal escrito no cuenta hasta corregirla.
function totals(lines, totalDiscount) {
  const parsed = lines.map(parseLine);
  const ready = lines.map((_, i) => i).filter((i) => parsed[i].qtyMilli);
  const sums = computeSale(
    ready.map((i) => ({ priceCents: parsed[i].priceCents, qtyMilli: parsed[i].qtyMilli, discount: lines[i].discount })),
    totalDiscount,
  );
  if (sums.problem) return { parsed, sums: { ...sums, index: sums.index === null ? null : ready[sums.index] } };
  const byLine = lines.map(() => null);
  ready.forEach((i, k) => (byLine[i] = sums.lines[k]));
  return { parsed, sums: { ...sums, lines: byLine } };
}

function discountText(discount, cents) {
  if (!discount) return '';
  return discount.kind === 'percent' ? `-${formatMoney(cents)} (${formatRate(discount.value)})` : `-${formatMoney(cents)}`;
}

// Descuento por porcentaje o monto, de una línea o del total. onApply(null) lo quita.
function openDiscount({ title, base, current, onApply }) {
  let kind = current?.kind ?? 'percent';
  const value = textInput({
    inputmode: 'decimal',
    maxlength: 18,
    value: current ? (current.kind === 'percent' ? formatRate(current.value).replace(' %', '') : centsToPlain(current.value)) : '',
  });
  const valueField = field({ label: 'Porcentaje', control: value, hint: `Sobre ${formatMoney(base)}.` });
  const kinds = createRadioGroup({
    label: 'Tipo de descuento',
    options: Object.entries(DISCOUNT_KINDS).map(([v, label]) => ({ value: v, label })),
    value: kind,
    onChange: (next) => {
      kind = next;
      valueField.el.querySelector('.field-label').textContent = kind === 'percent' ? 'Porcentaje' : 'Monto (L)';
      valueField.setError('');
    },
  });
  valueField.el.querySelector('.field-label').textContent = kind === 'percent' ? 'Porcentaje' : 'Monto (L)';
  const remove = current
    ? h(
        'button',
        {
          type: 'button',
          class: 'btn btn-small',
          onclick: () => {
            modal.close();
            onApply(null);
            toast('Descuento quitado.');
          },
        },
        'Quitar el descuento',
      )
    : null;
  const modal = openModal({
    title,
    size: 'sm',
    submitLabel: 'Aplicar descuento',
    body: h('div', { class: 'stack' }, kinds.el, valueField.el, remove),
    onSubmit: () => {
      let discount;
      if (kind === 'percent') {
        const rate = parseRate(value.value);
        if (!rate.ok) {
          valueField.setError(rate.error);
          value.focus();
          return false;
        }
        discount = { kind, value: rate.value };
      } else {
        const amount = parseMoney(value.value);
        const problem = !amount.ok
          ? amount.error
          : amount.value === 0
            ? 'El descuento tiene que ser mayor que 0.'
            : amount.value > base
              ? `El descuento no puede pasar de ${formatMoney(base)}.`
              : '';
        if (problem) {
          valueField.setError(problem);
          value.focus();
          return false;
        }
        discount = { kind, value: amount.value };
      }
      onApply(discount);
      toast('Descuento aplicado.');
      return true;
    },
  });
  return modal;
}

// Antes de agregar: un producto sin existencia o con el primer lote vencido pide confirmar.
async function confirmAdd(item) {
  if (item.kind !== 'product') return true;
  if (item.stockMilli <= 0) {
    return confirmDialog({
      title: 'Sin existencia registrada',
      message: `${item.name} tiene existencia 0 en el sistema. Si está en el estante, se puede vender igual: la venta suma esa cantidad al inventario, la rebaja y queda en la auditoría.`,
      confirmLabel: 'Vender sin existencia',
    });
  }
  if (item.expiredLot) {
    return confirmDialog({
      title: 'Lote vencido',
      message: `El lote de ${item.name} que sale primero venció el ${item.expiredLot.expiresOn}. Revisar el producto antes de entregarlo.`,
      confirmLabel: 'Agregar de todas formas',
    });
  }
  return true;
}

async function findSellable(text) {
  const { rows } = await call('sales.search', { search: text });
  return rows.map((item) => ({
    value: item.id,
    label: item.name,
    detail: item.code,
    meta:
      item.kind === 'service'
        ? `Servicio · sugerido ${formatMoney(item.priceCents)}`
        : `${formatMoney(item.priceCents)} por ${item.unitName} · hay ${formatQuantityWithUnit(item.stockMilli, item.unitName)}${item.expiredLot ? ' · lote vencido' : ''}`,
    item,
  }));
}

// Lo guardado, para dar el cambio: el número, el total, los pagos y el cambio en grande.
function showSaved(sale, onClose) {
  openModal({
    title: `Venta ${sale.code} guardada`,
    size: 'sm',
    onClose,
    body: h(
      'div',
      { class: 'stack' },
      h(
        'dl',
        { class: 'facts' },
        h('dt', {}, 'Total'),
        h('dd', { class: 'num' }, formatMoney(sale.totalCents)),
        sale.payments.flatMap((p) => [h('dt', {}, PAYMENT_METHODS[p.method]), h('dd', { class: 'num' }, formatMoney(p.amountCents))]),
        sale.cashReceivedCents !== null
          ? [h('dt', {}, 'Efectivo recibido'), h('dd', { class: 'num' }, formatMoney(sale.cashReceivedCents))]
          : [],
      ),
      // El cambio va grande: es lo que el cajero entrega en ese momento.
      sale.cashReceivedCents !== null
        ? h(
            'p',
            { class: 'sale-total checkout-total' },
            h('span', {}, 'Cambio'),
            h('strong', { class: 'num' }, formatMoney(sale.changeCents)),
          )
        : null,
    ),
  });
}

export function renderSell(main) {
  draft ??= newDraft();
  const sale = draft;
  const search = createSearchBox({
    placeholder: 'Nombre o código, por ejemplo meloxicam o MED-001',
    search: findSellable,
    onPick: (option) => addItem(option.item),
  });
  const searchField = field({ label: 'Buscar producto o servicio (F2)', control: search });
  const linesHolder = h('div', {});
  const summary = h('div', { class: 'stack', 'aria-live': 'polite' });
  const problem = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const charge = h('button', { type: 'button', class: 'btn btn-primary sale-charge', onclick: () => checkout() }, 'Cobrar (F8)');
  const totalDiscountButton = h(
    'button',
    { type: 'button', class: 'btn btn-small', onclick: () => discountTotal() },
    'Descuento al total (F6)',
  );
  const clear = h('button', { type: 'button', class: 'btn btn-small', onclick: () => clearSale() }, 'Vaciar venta');
  let refs = [];

  async function addItem(item) {
    const existing = sale.lines.find((l) => l.item.id === item.id && l.unit === BASE && l.item.kind === 'product');
    if (!existing && sale.lines.length >= SALE_LINES_MAX) {
      toast(LINES_FULL, { type: 'error' });
      return;
    }
    if (!(await confirmAdd(item))) {
      search.focus();
      return;
    }
    if (existing) {
      const parsed = parseQuantity(existing.qtyText, { allowFraction: allowsFraction(existing) });
      existing.qtyText = quantityToPlain((parsed.ok ? parsed.value : 0) + 1000);
    } else {
      sale.lines.push({
        key: uid('line'),
        item,
        unit: BASE,
        qtyText: '1',
        priceText: item.kind === 'service' ? centsToPlain(item.priceCents) : '',
        discount: null,
      });
    }
    paint();
    toast(`Agregado a la venta: ${item.name}.`, { key: 'sale-added' });
    search.focus();
  }

  function removeLine(index) {
    const [removed] = sale.lines.splice(index, 1);
    paint();
    toast(`Quitado de la venta: ${removed.item.name}.`, { key: 'sale-added' });
    search.focus();
  }

  function clearSale() {
    sale.lines.length = 0;
    sale.totalDiscount = null;
    paint();
    search.focus();
  }

  function discountTotal() {
    if (!sale.lines.length) return;
    const { sums } = totals(sale.lines, null);
    if (sums.problem) return;
    openDiscount({
      title: 'Descuento al total',
      base: sums.total,
      current: sale.totalDiscount,
      onApply: (discount) => {
        sale.totalDiscount = discount;
        paint();
      },
    });
  }

  function lineRow(line, index) {
    const ref = { line };
    const name = line.item.name;
    ref.qty = textInput({ value: line.qtyText, inputmode: 'decimal', maxlength: 18, 'aria-label': `Cantidad de ${name}` });
    ref.qtyError = h('p', { class: 'field-error', 'aria-live': 'polite' });
    ref.stockHint = h('p', { class: 'field-hint' });
    ref.amount = h('strong', { class: 'num' });
    ref.discountNote = h('span', { class: 'field-hint' });
    ref.qty.addEventListener('input', () => {
      line.qtyText = ref.qty.value;
      update();
    });
    ref.qty.addEventListener('change', () => update({ show: true }));
    let unitCell = h('span', {}, line.item.kind === 'service' ? 'Servicio' : line.item.unitName);
    if (line.item.kind === 'product' && line.item.saleUnits.length) {
      ref.unit = createSelect({
        ariaLabel: `Unidad de ${name}`,
        options: [
          { value: BASE, label: line.item.unitName, detail: formatMoney(line.item.priceCents) },
          ...line.item.saleUnits.map((u) => ({
            value: u.id,
            label: u.name,
            detail: `${formatQuantityWithUnit(u.factorMilli, line.item.unitName)} · ${formatMoney(u.priceCents)}`,
          })),
        ],
        value: line.unit,
        onChange: (value) => {
          line.unit = value;
          line.discount = null;
          paint();
          refs[index]?.qty.focus();
        },
      });
      unitCell = ref.unit.el;
    }
    let priceCell = h('span', { class: 'num' }, formatMoney(unitOf(line)?.priceCents ?? line.item.priceCents));
    if (line.item.kind === 'service') {
      ref.price = textInput({ value: line.priceText, inputmode: 'decimal', maxlength: 18, 'aria-label': `Precio de ${name}` });
      ref.priceError = h('p', { class: 'field-error', 'aria-live': 'polite' });
      ref.price.addEventListener('input', () => {
        line.priceText = ref.price.value;
        update();
      });
      ref.price.addEventListener('change', () => update({ show: true }));
      priceCell = h(
        'div',
        { class: 'sale-cell' },
        ref.price,
        h('p', { class: 'field-hint' }, `Sugerido ${formatMoney(line.item.priceCents)}`),
        ref.priceError,
      );
    }
    ref.row = h(
      'tr',
      { dataset: { line: line.key } },
      h('td', {}, h('span', { class: 'cell-name' }, name), h('span', { class: 'muted small' }, ` ${line.item.code}`)),
      h('td', {}, h('div', { class: 'sale-cell sale-qty' }, ref.qty, ref.qtyError, ref.stockHint)),
      h('td', {}, unitCell),
      h('td', { class: 'num' }, priceCell),
      h('td', { class: 'num' }, h('div', { class: 'sale-cell' }, ref.amount, ref.discountNote)),
      h(
        'td',
        {},
        h(
          'div',
          { class: 'row-actions row-actions-compact' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              onclick: () => {
                const { sums, parsed } = totals(sale.lines, null);
                const gross = sums.lines?.[index]?.gross ?? 0;
                if (!parsed[index].qtyMilli) {
                  update({ show: true });
                  ref.qty.focus();
                  return;
                }
                openDiscount({
                  title: `Descuento a ${name}`,
                  base: gross,
                  current: line.discount,
                  onApply: (discount) => {
                    line.discount = discount;
                    paint();
                  },
                });
              },
            },
            line.discount ? 'Cambiar descuento' : 'Descuento',
            h('span', { class: 'visually-hidden' }, ` a ${name}`),
          ),
          h(
            'button',
            { type: 'button', class: 'btn btn-small', onclick: () => removeLine(index) },
            'Quitar',
            h('span', { class: 'visually-hidden' }, ` ${name}`),
          ),
        ),
      ),
    );
    return ref;
  }

  // Pone al día importes, avisos y totales sin redibujar las líneas: el cursor queda donde estaba.
  // show marca los datos mal escritos; mientras se escribe solo se recalcula.
  function update({ show = false } = {}) {
    const { parsed, sums } = totals(sale.lines, sale.totalDiscount);
    const requested = new Map();
    sale.lines.forEach((line, i) => {
      if (line.item.kind !== 'product' || !parsed[i].qtyMilli) return;
      const base = Number(baseQuantity(parsed[i].qtyMilli, unitOf(line)?.factorMilli ?? 1000) ?? 0n);
      requested.set(line.item.id, (requested.get(line.item.id) ?? 0) + base);
    });
    refs.forEach((ref, i) => {
      const p = parsed[i];
      const line = ref.line;
      const lineProblem = sums.index === i && sums.field === 'quantityMilli' ? sums.problem : '';
      if (show || !p.qtyError) setError(ref.qty, ref.qtyError, p.qtyError || lineProblem);
      if (ref.price && (show || !p.priceError)) setError(ref.price, ref.priceError, p.priceError);
      const l = sums.lines?.[i];
      ref.amount.textContent = l ? formatMoney(l.gross - l.discount) : '';
      ref.discountNote.textContent = l && line.discount ? discountText(line.discount, l.discount) : '';
      const wanted = requested.get(line.item.id) ?? 0;
      ref.stockHint.textContent =
        line.item.kind === 'product' && wanted > line.item.stockMilli
          ? `Hay ${formatQuantityWithUnit(Math.max(line.item.stockMilli, 0), line.item.unitName)}. Lo que falta se registra como venta sin existencia.`
          : '';
    });
    // Un problema de la cantidad va junto a la línea; los demás, encima de Cobrar.
    problem.textContent = sums.problem && sums.field !== 'quantityMilli' ? sums.problem : '';
    const s = sums.problem ? null : sums;
    summary.replaceChildren(
      row('Subtotal', s ? formatMoney(s.subtotal) : ''),
      row('Descuentos de las líneas', s && s.linesDiscount ? `-${formatMoney(s.linesDiscount)}` : formatMoney(0)),
      row('Descuento al total', s && sale.totalDiscount ? discountText(sale.totalDiscount, s.totalDiscount) : formatMoney(0)),
      h('p', { class: 'sale-total' }, h('span', {}, 'Total'), h('strong', { class: 'num' }, s ? formatMoney(s.total) : '')),
    );
    const empty = !sale.lines.length;
    for (const button of [charge, totalDiscountButton, clear]) button.disabled = empty;
    totalDiscountButton.textContent = sale.totalDiscount ? 'Cambiar descuento al total (F6)' : 'Descuento al total (F6)';
    return { parsed, sums };
  }

  function row(label, value) {
    return h('p', { class: 'sale-row' }, h('span', {}, label), h('span', { class: 'num' }, value));
  }

  function setError(input, el, message) {
    el.textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function paint() {
    if (!sale.lines.length) {
      sale.totalDiscount = null;
      refs = [];
      linesHolder.replaceChildren(
        emptyState({ message: 'La venta está vacía. Buscar un producto o servicio por nombre o código para agregarlo.' }),
      );
    } else {
      refs = sale.lines.map(lineRow);
      linesHolder.replaceChildren(
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'sale-lines' },
            h('caption', { class: 'visually-hidden' }, 'Líneas de la venta'),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Producto o servicio', 'Cantidad', 'Unidad', 'Precio', 'Importe', 'Acciones'].map((t) =>
                  h('th', { scope: 'col', class: ['Precio', 'Importe'].includes(t) ? 'num' : null }, t),
                ),
              ),
            ),
            h(
              'tbody',
              {},
              refs.map((r) => r.row),
            ),
          ),
        ),
      );
    }
    update();
  }

  function checkout() {
    if (!sale.lines.length) return;
    const { parsed, sums } = update({ show: true });
    const bad = refs.find((r, i) => parsed[i].qtyError || parsed[i].priceError);
    if (bad) {
      (parsed[refs.indexOf(bad)].qtyError ? bad.qty : bad.price).focus();
      return;
    }
    if (sums.problem) {
      if (sums.field === 'quantityMilli') refs[sums.index].qty.focus();
      else toast(sums.problem, { type: 'error' });
      return;
    }
    openCheckout({
      total: sums.total,
      send: (payments) =>
        call('sales.create', {
          id: sale.id,
          lines: sale.lines.map(linePayload),
          totalDiscount: sale.totalDiscount,
          ...payments,
        }),
      done: (saved) => {
        draft = newDraft();
        attentionChanged();
        toast(`Venta ${saved.code} guardada.`);
        renderSell(main);
        showSaved(saved, () => main.querySelector('.search-box input')?.focus());
      },
    });
  }

  function lineIndexWithFocus() {
    const key = document.activeElement?.closest?.('tr[data-line]')?.dataset.line;
    const index = sale.lines.findIndex((l) => l.key === key);
    return index >= 0 ? index : sale.lines.length - 1;
  }

  function onKeys(event) {
    if (!main.contains(charge)) {
      document.removeEventListener('keydown', onKeys);
      return;
    }
    if (document.querySelector('.modal-backdrop')) return;
    if (event.key === 'F2') {
      event.preventDefault();
      search.focus();
    } else if (event.key === 'F4' && refs.length) {
      event.preventDefault();
      refs.at(-1).qty.focus();
      refs.at(-1).qty.select();
    } else if (event.key === 'F6') {
      event.preventDefault();
      discountTotal();
    } else if (event.key === 'F8') {
      event.preventDefault();
      checkout();
    } else if (event.key === 'Delete' && event.ctrlKey && sale.lines.length) {
      event.preventDefault();
      removeLine(lineIndexWithFocus());
    }
  }

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, h('h1', { tabindex: '-1' }, 'Vender'), h('p', { class: 'muted' }, `Hoy ${todayLocal()}`)),
      h('a', { href: '#/ventas', class: 'btn' }, 'Ventas registradas'),
    ),
    h(
      'div',
      { class: 'sale-grid' },
      h('section', { class: 'panel stack', 'aria-label': 'Líneas de la venta' }, searchField.el, linesHolder),
      h(
        'aside',
        { class: 'sale-side' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'sale-total-title' },
          h('h2', { id: 'sale-total-title' }, 'Total de la venta'),
          summary,
          problem,
          charge,
          h('div', { class: 'sale-actions' }, totalDiscountButton, clear),
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'sale-keys-title' },
          h('h2', { id: 'sale-keys-title' }, 'Atajos de teclado'),
          h(
            'dl',
            { class: 'shortcuts' },
            SALE_SHORTCUTS.flatMap(([key, label]) => [h('dt', {}, h('kbd', {}, key)), h('dd', {}, label)]),
          ),
        ),
      ),
    ),
  );
  paint();
  search.focus();
  document.addEventListener('keydown', onKeys);
}

// Cobro: uno o varios métodos que suman el total, con el efectivo recibido y el cambio.
function openCheckout({ total, send, done }) {
  const payments = createPaymentsEditor({ total });
  let saved = null;
  const modal = openModal({
    title: 'Cobrar',
    size: 'lg',
    submitLabel: 'Confirmar cobro',
    busyLabel: 'Guardando...',
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'sale-total checkout-total' }, h('span', {}, 'Total a cobrar'), h('strong', { class: 'num' }, formatMoney(total))),
      h('h3', {}, 'Pagos'),
      payments.el,
    ),
    onSubmit: async () => {
      const values = payments.collect();
      if (!values) return false;
      try {
        saved = (await send(values)).sale;
      } catch (error) {
        if (error instanceof ApiError && payments.showError(error)) return false;
        throw error;
      }
      return true;
    },
    onClose: () => {
      if (saved) setTimeout(() => done(saved));
    },
  });
  if (!modal) return;
  modal.root.addEventListener('keydown', (event) => {
    const method = event.altKey && METHOD_ORDER[Number(event.key) - 1];
    if (!method) return;
    event.preventDefault();
    payments.focusMethod(method);
  });
  payments.focus();
}
