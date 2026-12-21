// Vender: buscar, agregar, cambiar cantidad y precio, descuentos y cobro, todo con teclado (RD-24, plan Fase 5).
import { h, uid } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { createSearchBox } from '../ui/search-box.js';
import { createRadioGroup } from '../ui/radio.js';
import { confirmDialog, openModal } from '../ui/modal.js';
import { emptyState } from '../ui/states.js';
import { dismissToast, toast } from '../ui/toast.js';
import { attentionChanged } from '../ui/attention.js';
import { fitMoney } from '../ui/fit-money.js';
import { call } from '../api.js';
import { formatMoney, formatQuantityWithUnit, quantityToPlain, todayLocal } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { parseQuantity } from '../shared/quantity.js';
import {
  baseQuantity,
  computeSale,
  DISCOUNT_KINDS,
  formatRate,
  lineGross,
  parseRate,
  PAYMENT_METHODS,
  SALE_LINES_MAX,
  SERVICE_WHOLE,
} from '../shared/sales.js';
import { openCheckout } from './checkout.js';
import { ensureCashOpen } from './cash.js';
import { printTicket } from './ticket.js';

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
  ['Alt+4', 'En el cobro: vender a crédito o quitar el crédito'],
  ['Enter', 'En el cobro: confirmar'],
];
const LINES_FULL = `La venta ya tiene ${SALE_LINES_MAX} líneas. Cobrar esta venta y registrar el resto en otra.`;
const LINES_FULL_KEY = 'sale-full';
// Un Enter repetido no cierra la ventana del cambio ni acepta un aviso al agregar antes de que el cajero los lea.
const ENTER_HOLD_MS = 800;
// Si la impresora tarda más que esto, la ventana dice que está imprimiendo; si no, el aviso no alcanza a parpadear.
const PRINTING_NOTICE_MS = 300;
const LINE_FIELD = /^lines\.(\d+)\.(\w+)$/;

// La venta en curso sobrevive a ir a otra pantalla y volver; se descarta al cerrar la sesión.
let draft = null;
// Los atajos de la pantalla dibujada: al volver a dibujarla se quitan los anteriores, para que no se acumulen.
let keys = null;

export function clearSaleDraft() {
  draft = null;
}

function newDraft() {
  // confirmed: productos cuya existencia 0 o lote vencido ya se aceptó en esta venta, para no preguntar otra vez.
  return { id: crypto.randomUUID(), lines: [], totalDiscount: null, totalError: '', confirmed: new Set() };
}

const unitOf = (line) => (line.unit === BASE ? null : line.item.saleUnits.find((u) => u.id === line.unit));
// Un producto sin fracción se vende por cantidades enteras, también en sus otras formas de venta.
const allowsFraction = (line) => line.item.kind === 'product' && line.item.allowsFraction;

function parseLine(line) {
  const service = line.item.kind === 'service';
  // Un servicio se revisa aparte para que el aviso diga servicio y no producto.
  const qty = parseQuantity(line.qtyText, { allowFraction: service || allowsFraction(line) });
  let qtyError = qty.ok ? '' : qty.error;
  if (qty.ok && service && qty.value % 1000 !== 0) qtyError = SERVICE_WHOLE;
  if (qty.ok && !service && baseQuantity(qty.value, unitOf(line)?.factorMilli ?? 1000) === null) {
    qtyError = `En ${line.item.unitName} quedaría con más de 3 decimales. Escribir otra cantidad.`;
  }
  let priceCents = unitOf(line)?.priceCents ?? line.item.priceCents;
  let priceError = '';
  if (service) {
    const price = parseMoney(line.priceText);
    if (!line.priceText.trim()) priceError = 'Ingresar el precio.';
    else if (!price.ok) priceError = price.error;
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
  const ready = lines.map((_, i) => i).filter((i) => parsed[i].qtyMilli && !parsed[i].priceError);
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

// El descuento al total se muestra aunque ya no quepa: cents es null cuando no se pudo calcular.
function totalDiscountText(discount, cents) {
  if (!discount) return formatMoney(0);
  if (cents !== null) return discountText(discount, cents);
  return discount.kind === 'percent' ? formatRate(discount.value) : `-${formatMoney(discount.value)}`;
}

// Un aviso de la capa de datos se quita al cambiar el dato que nombra.
function clearServerError(line, ...fields) {
  if (fields.includes(line.serverError?.field)) line.serverError = null;
}

// Descuento por porcentaje o monto, de una línea o del total. onApply(null) lo quita.
// onClose da el foco a algo que siga en la venta: aplicar el descuento vuelve a dibujar las líneas.
function openDiscount({ title, base, current, onApply, onClose }) {
  let kind = current?.kind ?? 'percent';
  const value = textInput({
    inputmode: 'decimal',
    maxlength: 18,
    value: current ? (current.kind === 'percent' ? formatRate(current.value).replace(' %', '') : centsToPlain(current.value)) : '',
  });
  const label = () => (kind === 'percent' ? 'Porcentaje' : 'Monto (L)');
  const valueField = field({ label: label(), control: value, hint: `Sobre ${formatMoney(base)}.` });
  const kinds = createRadioGroup({
    label: 'Tipo de descuento',
    options: Object.entries(DISCOUNT_KINDS).map(([v, label]) => ({ value: v, label })),
    value: kind,
    onChange: (next) => {
      kind = next;
      valueField.setLabel(label());
      valueField.setError('');
    },
  });
  const remove = current
    ? h(
        'button',
        {
          type: 'button',
          class: 'btn btn-small',
          onclick: () => {
            onApply(null);
            modal.close();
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
    onClose,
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
}

const asksToConfirm = (item) => item.kind === 'product' && (item.stockMilli <= 0 || Boolean(item.expiredLot));

// Antes de agregar: un producto sin existencia o con el primer lote vencido pide confirmar.
async function confirmAdd(item) {
  if (!asksToConfirm(item)) return true;
  if (item.stockMilli <= 0) {
    return confirmDialog({
      title: 'Sin existencia registrada',
      message: `${item.name} tiene existencia 0 en el sistema. Si está en el estante, se puede vender igual: la venta suma esa cantidad al inventario, la rebaja y queda en la auditoría.`,
      confirmLabel: 'Vender sin existencia',
      holdMs: ENTER_HOLD_MS,
    });
  }
  if (item.expiredLot) {
    return confirmDialog({
      title: 'Lote vencido',
      message: `El lote de ${item.name} que sale primero venció el ${item.expiredLot.expiresOn}. Revisar el producto antes de entregarlo.`,
      confirmLabel: 'Agregar de todas formas',
      holdMs: ENTER_HOLD_MS,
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
// Al guardar la venta se imprime el ticket si hay impresora (plan, Fase 8). Si falla, la venta sigue guardada y la
// ventana ofrece reimprimir; si ya se cerró, un aviso dice qué venta no imprimió.
function showSaved(sale, onClose) {
  const openedAt = Date.now();
  let closed = false;
  let printing = false;
  const ticketStatus = h('p', { class: 'ticket-status', role: 'status' });
  const reprint = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => print(false) }, 'Reimprimir ticket');
  // El foco pasa a Cerrar para que Enter siga cerrando la ventana mientras imprime.
  const focusClose = () => modal?.root.querySelector('.modal-foot button:last-child')?.focus();
  async function print(first) {
    if (document.activeElement === reprint) focusClose();
    if (printing) return;
    printing = true;
    reprint.setAttribute('aria-disabled', 'true');
    ticketStatus.classList.remove('form-warning');
    const notice = setTimeout(() => (ticketStatus.textContent = 'Imprimiendo el ticket...'), PRINTING_NOTICE_MS);
    // Reimprimir desde aquí lleva la fecha: si el primer ticket salió tarde, los dos se distinguen.
    const { printed, problem } = await printTicket({ saleId: sale.id, whenConfigured: first, reprint: !first });
    clearTimeout(notice);
    printing = false;
    reprint.removeAttribute('aria-disabled');
    if (problem && closed) {
      toast(`Venta ${sale.code}: ${problem} El ticket se reimprime desde Ventas registradas.`, { type: 'error' });
    } else if (problem) {
      ticketStatus.classList.add('form-warning');
      ticketStatus.textContent = `La venta quedó guardada. ${problem}`;
      reprint.hidden = false;
    } else {
      if (document.activeElement === reprint) focusClose();
      reprint.hidden = true;
      ticketStatus.textContent = printed ? 'Ticket enviado a la impresora.' : '';
    }
  }
  const modal = openModal({
    title: `Venta ${sale.code} guardada`,
    size: 'sm',
    onClose: () => {
      closed = true;
      onClose();
    },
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
        sale.credit
          ? [h('dt', {}, `A crédito de ${sale.credit.customerName}`), h('dd', { class: 'num' }, formatMoney(sale.credit.creditCents))]
          : [],
      ),
      // El cambio va grande: es lo que el cajero entrega en ese momento.
      sale.cashReceivedCents !== null
        ? h(
            'p',
            { class: 'sale-total checkout-total fit-money-box' },
            h('span', {}, 'Cambio'),
            fitMoney(h('strong', { class: 'num' }, formatMoney(sale.changeCents))),
          )
        : null,
      ticketStatus,
      reprint,
    ),
  });
  // Si la ventana no se pudo abrir, el ticket sale igual y un fallo se avisa aparte.
  closed = !modal;
  print(true);
  // Un clic donde estaba Reimprimir, ya oculto, no deja el foco fuera de la ventana: sigue en Cerrar.
  modal?.root.addEventListener('mousedown', (event) => {
    if (!event.target.closest('button')) event.preventDefault();
  });
  // Clic o Enter en Cerrar no cuenta los primeros instantes; Esc sí cierra.
  modal?.root.addEventListener(
    'click',
    (event) => {
      if (Date.now() - openedAt < ENTER_HOLD_MS && event.target.closest('.modal-foot')) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true },
  );
}

export function renderSell(main) {
  draft ??= newDraft();
  const sale = draft;
  const controller = new AbortController();
  keys?.abort();
  keys = controller;
  const search = createSearchBox({
    placeholder: 'Nombre o código, por ejemplo meloxicam o MED-001',
    search: findSellable,
    onPick: (option) => addItem(option.item),
  });
  const searchField = field({ label: 'Buscar producto o servicio (F2)', control: search });
  searchField.el.classList.add('sale-search');
  const linesHolder = h('div', {});
  const summary = h('div', { class: 'stack sale-figures', 'aria-live': 'polite' });
  const problem = h('p', { class: 'field-error sale-problem', 'aria-live': 'polite' });
  const charge = h('button', { type: 'button', class: 'btn btn-primary sale-charge', onclick: () => checkout() }, 'Cobrar (F8)');
  const totalDiscountButton = h(
    'button',
    { type: 'button', class: 'btn btn-small', onclick: () => discountTotal() },
    'Descuento al total (F6)',
  );
  const clear = h('button', { type: 'button', class: 'btn btn-small', onclick: () => clearSale() }, 'Vaciar venta');
  let refs = [];
  const refOf = (line) => refs.find((r) => r.line === line);

  // Lo que trae la búsqueda es lo de ahora: precio, existencia y formas de venta pasan a las líneas de ese producto.
  function refreshItem(item) {
    for (const line of sale.lines) {
      if (line.item.id !== item.id) continue;
      line.item = item;
      line.serverError = null;
      if (line.unit !== BASE && !unitOf(line)) {
        line.unit = BASE;
        line.discount = null;
        toast(`La forma de venta de ${item.name} ya no está disponible: la línea pasó a ${item.unitName}.`);
      }
    }
  }

  async function addItem(item) {
    const existing = sale.lines.find((l) => l.item.id === item.id && l.unit === BASE && l.item.kind === 'product');
    if (!existing && sale.lines.length >= SALE_LINES_MAX) {
      toast(LINES_FULL, { type: 'error', key: LINES_FULL_KEY });
      return;
    }
    if (!sale.confirmed.has(item.id) && asksToConfirm(item)) {
      if (!(await confirmAdd(item))) {
        search.focus();
        return;
      }
      sale.confirmed.add(item.id);
    }
    refreshItem(item);
    let line = existing;
    let typo = false;
    if (existing) {
      const parsed = parseQuantity(existing.qtyText, { allowFraction: allowsFraction(existing) });
      // Una cantidad mal escrita no se reemplaza por 1: queda marcada para corregirla.
      if (parsed.ok) existing.qtyText = quantityToPlain(parsed.value + 1000);
      else typo = true;
    } else {
      line = {
        key: uid('line'),
        item,
        unit: BASE,
        qtyText: '1',
        priceText: item.kind === 'service' ? centsToPlain(item.priceCents) : '',
        discount: null,
        serverError: null,
      };
      sale.lines.push(line);
    }
    paint();
    const ref = refOf(line);
    ref.row.scrollIntoView({ block: 'nearest' });
    if (typo) {
      update({ show: true });
      ref.qty.focus();
      return;
    }
    toast(`Agregado a la venta: ${item.name}.`, { key: 'sale-added' });
    search.focus();
  }

  function removeLine(index) {
    const [removed] = sale.lines.splice(index, 1);
    dismissToast(LINES_FULL_KEY);
    paint();
    toast(`Quitado de la venta: ${removed.item.name}.`, { key: 'sale-added' });
    search.focus();
  }

  async function clearSale() {
    if (!sale.lines.length) return;
    const confirmed = await confirmDialog({
      title: 'Vaciar la venta',
      message: 'Se quitan todas las líneas y los descuentos de esta venta.',
      confirmLabel: 'Vaciar venta',
      danger: true,
    });
    if (!confirmed || draft !== sale || !main.contains(charge)) return;
    // Otra venta, con su propio identificador: la vaciada no se guardó y no debe confundirse con la nueva (RD-30).
    draft = newDraft();
    dismissToast(LINES_FULL_KEY);
    renderSell(main);
    toast('Venta vaciada.');
  }

  // Lleva el foco al primer dato que impide seguir y devuelve true; false si no hay ninguno.
  function focusProblem(sums) {
    const { parsed } = update({ show: true });
    const bad = parsed.findIndex((p) => p.qtyError || p.priceError);
    if (bad >= 0) {
      (parsed[bad].qtyError ? refs[bad].qty : refs[bad].price).focus();
      return true;
    }
    if (!sums.problem) return false;
    if (sums.index === null) (sale.totalDiscount ? totalDiscountButton : refs.at(-1).qty).focus();
    else (sums.field === 'discount' ? refs[sums.index].discount : refs[sums.index].qty).focus();
    return true;
  }

  function discountTotal() {
    if (!sale.lines.length) return;
    const { sums } = totals(sale.lines, null);
    if (focusProblem(sums)) return;
    openDiscount({
      title: 'Descuento al total',
      base: sums.total,
      current: sale.totalDiscount,
      onApply: (discount) => {
        sale.totalDiscount = discount;
        sale.totalError = '';
        paint();
      },
      onClose: () => totalDiscountButton.focus(),
    });
  }

  function lineRow(line, index) {
    const ref = { line };
    const name = line.item.name;
    ref.qty = textInput({ value: line.qtyText, inputmode: 'decimal', maxlength: 18, 'aria-label': `Cantidad de ${name}` });
    ref.qtyError = h('p', { class: 'field-error', 'aria-live': 'polite' });
    ref.stockHint = h('p', { class: 'field-hint' });
    ref.lineError = h('p', { class: 'field-error', 'aria-live': 'polite' });
    ref.amount = h('strong', { class: 'num' });
    ref.discountNote = h('span', { class: 'field-hint' });
    ref.qty.addEventListener('input', () => {
      line.qtyText = ref.qty.value;
      clearServerError(line, 'quantityMilli');
      update();
    });
    ref.qty.addEventListener('change', () => update({ show: true }));
    let unitCell = h('span', { class: 'field-hint' }, line.item.kind === 'service' ? 'Servicio' : line.item.unitName);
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
          clearServerError(line, 'saleUnitId', 'quantityMilli');
          // El importe cambia con la unidad, así que el descuento ya no corresponde.
          if (line.discount) {
            line.discount = null;
            toast(`Descuento quitado de ${name}: cambió la unidad.`, { key: 'sale-added' });
          }
          paint();
          refOf(line)?.qty.focus();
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
        clearServerError(line, 'priceCents');
        update();
      });
      ref.price.addEventListener('change', () => update({ show: true }));
      priceCell = h(
        'div',
        { class: 'sale-cell' },
        ref.price,
        h('p', { class: 'field-hint' }, 'Sugerido ', h('span', { class: 'nowrap' }, formatMoney(line.item.priceCents))),
        ref.priceError,
      );
    }
    ref.discount = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-small',
        onclick: () => {
          const p = parseLine(line);
          const gross = p.qtyMilli && !p.priceError ? lineGross(p.priceCents, p.qtyMilli) : null;
          if (!gross) {
            update({ show: true });
            (p.priceError ? ref.price : ref.qty).focus();
            return;
          }
          openDiscount({
            title: `Descuento a ${name}`,
            base: gross,
            current: line.discount,
            onApply: (discount) => {
              line.discount = discount;
              clearServerError(line, 'discount');
              paint();
              // El botón se dibujó de nuevo: el foco vuelve al de esta línea y no se pierde.
              refOf(line)?.discount.focus();
            },
          });
        },
      },
      'Descuento',
      h('span', { class: 'visually-hidden' }, ` a ${name}`),
    );
    ref.remove = h(
      'button',
      { type: 'button', class: 'btn btn-small', onclick: () => removeLine(index) },
      'Quitar',
      h('span', { class: 'visually-hidden' }, ` ${name}`),
    );
    ref.row = h(
      'tr',
      { dataset: { line: line.key } },
      h('td', {}, h('span', { class: 'cell-name' }, name), h('span', { class: 'muted small sale-code' }, line.item.code), ref.lineError),
      // La unidad va debajo de la cantidad: se leen juntas y la tabla cabe sin desplazarse de lado.
      h('td', {}, h('div', { class: 'sale-cell sale-qty' }, ref.qty, unitCell, ref.qtyError, ref.stockHint)),
      h('td', { class: 'num' }, priceCell),
      h('td', { class: 'num' }, h('div', { class: 'sale-cell' }, ref.amount, ref.discountNote)),
      h('td', {}, h('div', { class: 'row-actions row-actions-compact' }, ref.discount, ref.remove)),
    );
    return ref;
  }

  // Pone al día importes, avisos y totales sin redibujar las líneas: el cursor queda donde estaba.
  // show marca los datos mal escritos; mientras se escribe solo se recalcula.
  function update({ show = false } = {}) {
    const { parsed, sums } = totals(sale.lines, sale.totalDiscount);
    // Si lo único que no cabe es el descuento al total, el resumen se arma sin él.
    const withoutTotal = sums.problem && sums.index === null && sale.totalDiscount ? totals(sale.lines, null).sums : null;
    const base = sums.problem ? (withoutTotal?.problem ? null : withoutTotal) : sums;
    const requested = new Map();
    sale.lines.forEach((line, i) => {
      if (line.item.kind !== 'product' || !parsed[i].qtyMilli) return;
      const qty = Number(baseQuantity(parsed[i].qtyMilli, unitOf(line)?.factorMilli ?? 1000) ?? 0n);
      requested.set(line.item.id, (requested.get(line.item.id) ?? 0) + qty);
    });
    refs.forEach((ref, i) => {
      const p = parsed[i];
      const line = ref.line;
      const server = line.serverError;
      const own = (f) => (sums.index === i && sums.field === f ? sums.problem : '') || (server?.field === f ? server.message : '');
      if (show || !p.qtyError) setError(ref.qty, ref.qtyError, p.qtyError || own('quantityMilli'));
      if (ref.price && (show || !p.priceError)) setError(ref.price, ref.priceError, p.priceError || own('priceCents'));
      // Lo que no tiene campo propio (producto desactivado, unidad que ya no está, descuento) va debajo del nombre.
      const hasInput = server?.field === 'quantityMilli' || (server?.field === 'priceCents' && ref.price);
      ref.lineError.textContent = own('discount') || (server && !hasInput && server.field !== 'discount' ? server.message : '');
      ref.unit?.setInvalid(server?.field === 'saleUnitId');
      const l = base?.lines?.[i];
      ref.amount.textContent = l ? formatMoney(l.gross - l.discount) : '';
      ref.discountNote.textContent = l && line.discount ? discountText(line.discount, l.discount) : '';
      const wanted = requested.get(line.item.id) ?? 0;
      ref.stockHint.textContent =
        line.item.kind === 'product' && wanted > line.item.stockMilli
          ? `Hay ${formatQuantityWithUnit(Math.max(line.item.stockMilli, 0), line.item.unitName)}. Lo que falta se registra como venta sin existencia.`
          : '';
    });
    // Un problema de una línea va junto a ella; el del total, encima de Cobrar.
    problem.textContent = sums.problem && sums.index === null ? sums.problem : sale.totalError;
    const s = sums.problem ? null : sums;
    summary.replaceChildren(
      row('Subtotal', base ? formatMoney(base.subtotal) : ''),
      row('Descuentos de las líneas', base?.linesDiscount ? `-${formatMoney(base.linesDiscount)}` : formatMoney(0)),
      row('Descuento al total', totalDiscountText(sale.totalDiscount, s ? s.totalDiscount : null)),
      h(
        'p',
        { class: 'sale-total fit-money-box' },
        h('span', {}, 'Total'),
        fitMoney(h('strong', { class: 'num' }, s ? formatMoney(s.total) : '')),
      ),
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
      sale.totalError = '';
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
              'colgroup',
              {},
              ['name', 'qty', 'money', 'money', 'actions'].map((c) => h('col', { class: `sale-col-${c}` })),
            ),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Producto o servicio', 'Cantidad y unidad', 'Precio', 'Importe', 'Acciones'].map((t) =>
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

  // Un aviso de la capa de datos sobre una línea o el descuento al total va junto a ese dato, con el foco ahí.
  function showServerError(error) {
    if (draft !== sale || !main.contains(charge)) return;
    const match = LINE_FIELD.exec(error.field ?? '');
    const line = match ? sale.lines[Number(match[1])] : null;
    if (line) line.serverError = { field: match[2], message: error.message };
    else sale.totalError = error.message;
    paint();
    if (!line) {
      totalDiscountButton.focus();
      return;
    }
    const ref = refOf(line);
    const target = { quantityMilli: ref.qty, priceCents: ref.price, saleUnitId: ref.unit, discount: ref.discount }[match[2]];
    (target ?? ref.remove).focus();
    ref.row.scrollIntoView({ block: 'nearest' });
  }

  async function checkout() {
    if (!sale.lines.length) return;
    const { sums } = totals(sale.lines, sale.totalDiscount);
    if (focusProblem(sums)) return;
    // Sin caja abierta, primero se abre (plan, Fase 7); la venta en curso queda como estaba.
    if (!(await ensureCashOpen())) return;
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
      fail: showServerError,
      isLineError: (error) => LINE_FIELD.test(error.field ?? '') || error.field === 'totalDiscount',
    });
  }

  function lineIndexWithFocus() {
    const key = document.activeElement?.closest?.('tr[data-line]')?.dataset.line;
    const index = sale.lines.findIndex((l) => l.key === key);
    return index >= 0 ? index : sale.lines.length - 1;
  }

  function onKeys(event) {
    if (!main.contains(charge)) {
      controller.abort();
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
    } else if (event.key === 'Delete' && event.ctrlKey && sale.lines.length && document.activeElement !== search.input) {
      // En la búsqueda Ctrl+Supr borra palabras del texto, no una línea de la venta.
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
      h('div', { class: 'panel sale-find' }, searchField.el),
      h('section', { class: 'panel sale-lines-panel', 'aria-label': 'Líneas de la venta' }, linesHolder),
      h(
        'aside',
        { class: 'sale-side' },
        h(
          'section',
          { class: 'panel stack sale-summary', 'aria-labelledby': 'sale-total-title' },
          h('h2', { id: 'sale-total-title' }, 'Total de la venta'),
          summary,
          problem,
          charge,
          h('div', { class: 'sale-actions' }, totalDiscountButton, clear),
        ),
        h(
          'section',
          { class: 'panel sale-keys', 'aria-labelledby': 'sale-keys-title' },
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
  document.addEventListener('keydown', onKeys, { signal: controller.signal });
}
