// Venta, cobro con pago mixto o crédito, ticket, y ventas registradas con anulación y devolución.
import { h, uid } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createSelect } from '../../../../inventario-temporal/public/js/ui/select.js';
import { createCheckbox } from '../../../../inventario-temporal/public/js/ui/checkbox.js';
import { createDatePicker } from '../../../../inventario-temporal/public/js/ui/datepicker.js';
import { field, textArea, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { centsToPlain, parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { parseQuantity } from '../../../../inventario-temporal/public/js/shared/quantity.js';
import { formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { normalizeText } from '../../../../inventario-temporal/public/js/shared/text.js';
import { TODAY, customers, items, sales, settings } from '../data.js';
import { customerBalance, customerById, discountFor, lineTotal, listState, saleCredit, saleTotal, store } from '../store.js';
import { CASH_CLOSED, VOID_WITH_RETURNS, openCash, previewReturn, registerReturn, registerSale, voidSale } from '../actions.js';
import { createPaymentsEditor } from '../payments.js';
import { shortcutList } from '../help.js';
import {
  allowsFraction,
  emptyState,
  focusSubmit,
  itemById,
  lotStatus,
  money,
  pageHead,
  pagedTable,
  qty,
  sketchNote,
  stockChip,
  stockOf,
  summaryRow,
} from '../ui.js';

function tabs(current) {
  return h(
    'nav',
    { class: 'tabs', 'aria-label': 'Ventas' },
    h('a', { href: '#/vender', 'aria-current': current === 'nueva' ? 'page' : null }, 'Venta nueva'),
    h('a', { href: '#/ventas', 'aria-current': current === 'registradas' ? 'page' : null }, 'Ventas registradas'),
  );
}

const unitOf = (item, key) => item.saleUnits.find((u) => u.key === key);

function lineLabel(line) {
  const item = itemById(line.itemId);
  return item.kind === 'service' ? item.name : `${item.name} (${unitOf(item, line.unitKey).label})`;
}

// Buscador de la venta: se escribe, las flechas recorren y Enter agrega. En la app será parte de la librería de componentes.
// Un producto desactivado o un servicio que no se ofrece en la sucursal no aparece al vender.
const isSellable = (item) => (item.kind === 'service' ? item.offered !== false : item.active !== false);

function productSearch(onPick) {
  const listId = uid('search-list');
  const input = h('input', {
    class: 'input',
    type: 'text',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': listId,
    'aria-autocomplete': 'list',
    autocomplete: 'off',
    placeholder: 'Nombre o código, por ejemplo ivermectina o MED-001',
  });
  const list = h('ul', { class: 'search-list', id: listId, role: 'listbox', hidden: true });
  let results = [];
  let active = -1;

  function show() {
    const text = normalizeText(input.value.trim());
    results = text ? items.filter((i) => isSellable(i) && normalizeText(`${i.name} ${i.code}`).includes(text)).slice(0, 8) : [];
    active = results.length ? 0 : -1;
    paint();
  }

  function paint() {
    list.replaceChildren(
      ...results.map((item, index) =>
        h(
          'li',
          {
            id: `${listId}-${index}`,
            role: 'option',
            'aria-selected': String(index === active),
            onmousedown: (event) => {
              event.preventDefault();
              pick(index);
            },
          },
          h('span', { class: 'search-name' }, item.name, h('span', { class: 'muted small' }, ` ${item.code}`)),
          h(
            'span',
            { class: 'search-meta small' },
            item.kind === 'service'
              ? `Servicio · sugerido ${money(item.price)}`
              : `${money(item.saleUnits[0].price)} · hay ${qty(stockOf(item), item.baseUnit)}`,
          ),
        ),
      ),
    );
    if (text() && !results.length)
      list.append(h('li', { class: 'search-empty' }, 'Ningún producto ni servicio coincide. Revisar el nombre o el código.'));
    list.hidden = !text();
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (active >= 0) input.setAttribute('aria-activedescendant', `${listId}-${active}`);
    else input.removeAttribute('aria-activedescendant');
  }

  const text = () => input.value.trim();

  function pick(index) {
    const item = results[index];
    if (!item) return;
    input.value = '';
    results = [];
    paint();
    onPick(item);
  }

  input.addEventListener('input', show);
  input.addEventListener('blur', () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault();
      active = (active + 1) % results.length;
      paint();
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault();
      active = (active - 1 + results.length) % results.length;
      paint();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(active);
    } else if (event.key === 'Escape' && text()) {
      event.preventDefault();
      input.value = '';
      show();
    }
  });
  const wrapper = h('div', { class: 'search' }, field({ label: 'Buscar producto o servicio (F2)', control: input }).el, list);
  return { el: wrapper, focus: () => input.focus() };
}

// Antes de agregar: lote vencido o producto sin existencia registrada piden confirmar.
function confirmAdd(item, add) {
  if (item.kind === 'service') return add();
  const stock = stockOf(item);
  if (stock <= 0) {
    const modal = openModal({
      title: 'Sin existencia registrada',
      size: 'sm',
      body: h(
        'p',
        {},
        `${item.name} tiene existencia 0 en el sistema. Si está en el estante, se puede vender igual: la venta suma esa cantidad al inventario, la rebaja y deja registrado quién lo hizo.`,
      ),
      submitLabel: 'Vender sin existencia',
      onSubmit: () => {
        add();
      },
    });
    focusSubmit(modal);
    return;
  }
  const first = item.lots.filter((l) => l.qty > 0 && l.expiresOn).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))[0];
  if (first && lotStatus(first) === 'expired') {
    const modal = openModal({
      title: 'Lote vencido',
      size: 'sm',
      body: h(
        'p',
        {},
        `El lote ${first.code} de ${item.name} venció el ${first.expiresOn}. Se vende primero porque es el que vence antes. Revisar el producto antes de entregarlo.`,
      ),
      submitLabel: 'Agregar de todas formas',
      onSubmit: () => {
        add();
      },
    });
    focusSubmit(modal);
    return;
  }
  add();
}

function openCashModal(onOpened, purpose = 'vender') {
  const modal = openModal({
    title: 'Abrir caja',
    size: 'sm',
    body: h(
      'div',
      { class: 'stack' },
      h('p', {}, `La caja de hoy está cerrada. Para ${purpose} hay que abrirla con el fondo fijo de la sucursal.`),
      summaryRow('Fondo fijo', money(settings.cashFund), { strong: true }),
    ),
    submitLabel: 'Abrir caja',
    onSubmit: () => {
      openCash();
      toast('Caja abierta');
      setTimeout(onOpened);
    },
  });
  focusSubmit(modal);
}

function discountModal({ title, base, onApply }) {
  const kind = createSelect({
    ariaLabel: 'Tipo de descuento',
    options: [
      { value: 'percent', label: 'Porcentaje' },
      { value: 'amount', label: 'Monto en lempiras' },
    ],
    value: 'percent',
  });
  const value = textInput({ inputmode: 'decimal' });
  const valueField = field({ label: 'Descuento', control: value, hint: `Sobre ${money(base)}.` });
  openModal({
    title,
    size: 'sm',
    body: h('div', { class: 'stack' }, field({ label: 'Tipo', control: kind }).el, valueField.el),
    submitLabel: 'Aplicar descuento',
    onSubmit: () => {
      const percent = kind.value === 'percent';
      const parsed = parseMoney(value.value);
      if (!value.value.trim()) {
        valueField.setError('Ingresar el descuento.');
        return false;
      }
      if (!parsed.ok) {
        valueField.setError(
          percent ? 'El porcentaje tiene que ser un número mayor que 0 y hasta 100, con hasta 2 decimales.' : parsed.error,
        );
        return false;
      }
      if (parsed.value === 0) {
        valueField.setError('El descuento tiene que ser mayor que 0.');
        return false;
      }
      if (percent && parsed.value > 10000) {
        valueField.setError('El porcentaje tiene que ser 100 o menos.');
        return false;
      }
      if (!percent && parsed.value > base) {
        valueField.setError(`El descuento no puede pasar de ${money(base)}.`);
        return false;
      }
      const rate = percent ? parsed.value : null;
      onApply(discountFor(base, rate, parsed.value), rate);
      toast('Descuento aplicado');
    },
  });
}

function ticket(sale) {
  const customer = sale.customerId ? customerById(sale.customerId) : null;
  const paid = sale.payments.reduce((sum, p) => sum + p.amount, 0);
  const total = saleTotal(sale);
  return h(
    'div',
    { class: 'ticket', 'aria-label': `Ticket de ${settings.ticketWidth} mm` },
    h('p', { class: 'ticket-center ticket-strong' }, settings.branch),
    h('p', { class: 'ticket-center' }, sale.at),
    h('p', {}, `Venta ${sale.number}`),
    h('p', {}, `Atendió: ${sale.user}`),
    h('hr'),
    sale.lines.map((l) => [
      h('p', {}, lineLabel(l)),
      h(
        'p',
        { class: 'ticket-row' },
        h('span', {}, `${formatQuantity(l.qty)} x ${money(l.price)}`),
        h('span', {}, money(lineTotal(l) + l.discount)),
      ),
      l.discount ? h('p', { class: 'ticket-row' }, h('span', {}, 'Descuento'), h('span', {}, `-${money(l.discount)}`)) : null,
    ]),
    h('hr'),
    h(
      'p',
      { class: 'ticket-row' },
      h('span', {}, 'Subtotal'),
      h('span', {}, money(sale.lines.reduce((sum, l) => sum + lineTotal(l) + l.discount, 0))),
    ),
    sale.totalDiscount
      ? h('p', { class: 'ticket-row' }, h('span', {}, 'Descuento al total'), h('span', {}, `-${money(sale.totalDiscount)}`))
      : null,
    h('p', { class: 'ticket-row ticket-strong' }, h('span', {}, 'Total'), h('span', {}, money(total))),
    sale.payments.map((p) => h('p', { class: 'ticket-row' }, h('span', {}, p.method), h('span', {}, money(p.amount)))),
    sale.change ? h('p', { class: 'ticket-row' }, h('span', {}, 'Cambio'), h('span', {}, money(sale.change))) : null,
    customer
      ? [
          h('hr'),
          h('p', {}, `Cliente: ${customer.name}`),
          h('p', { class: 'ticket-row' }, h('span', {}, 'Pagado'), h('span', {}, money(paid))),
          h('p', { class: 'ticket-row ticket-strong' }, h('span', {}, 'A crédito'), h('span', {}, money(sale.credit))),
        ]
      : null,
    h('p', { class: 'ticket-center' }, 'Comprobante interno, no es factura.'),
  );
}

export function openTicket(sale, { reprint = false } = {}) {
  openModal({
    title: reprint ? `Reimprimir ticket ${sale.number}` : `Venta ${sale.number} guardada`,
    size: 'sm',
    // El cobro que abrió el ticket ya no existe: sin esto el foco queda en la página y F2 sería el único camino.
    onClose: () => setTimeout(() => document.activeElement === document.body && document.querySelector('.search input')?.focus()),
    body: h(
      'div',
      { class: 'stack' },
      ticket(sale),
      // Sin onSubmit el pie solo dice Cerrar: con Cancelar parecería que se cancela una venta ya guardada.
      h(
        'div',
        { class: 'actions-row actions-end' },
        h(
          'button',
          { type: 'button', class: 'btn btn-primary', onclick: () => toast('En la app el ticket se envía a la impresora térmica.') },
          'Imprimir ticket',
        ),
      ),
      sketchNote(
        'Con impresora térmica configurada, el ticket sale solo al confirmar el cobro. Sin impresora, la venta se guarda igual y no se imprime nada.',
      ),
    ),
  });
}

function openCheckout({ cart, totalDiscount, onDone }) {
  const subtotal = cart.reduce((sum, l) => sum + lineTotal(l), 0);
  const total = subtotal - totalDiscount;
  let mode = 'contado';
  const payments = createPaymentsEditor({ initialAmount: total, onChange: () => updateCredit() });
  const modeButtons = ['contado', 'credito'].map((m) =>
    h(
      'button',
      {
        type: 'button',
        class: 'btn',
        'aria-pressed': String(m === mode),
        onclick: () => setMode(m),
      },
      m === 'contado' ? 'Contado' : 'A crédito (Alt+4)',
    ),
  );
  const customer = createSelect({
    ariaLabel: 'Cliente con crédito',
    placeholder: 'Seleccionar el cliente',
    options: customers.map((c) => ({ value: c.id, label: c.name, detail: c.identity || 'Sin número de identidad' })),
    onChange: () => {
      customerField.setError('');
      updateCredit();
    },
  });
  const customerField = field({ label: 'Cliente', control: customer });
  const creditInfo = h('div', { class: 'stack', 'aria-live': 'polite' });
  const creditBox = h('div', { class: 'stack credit-box', hidden: true }, customerField.el, creditInfo);
  const status = h('div', { class: 'checkout-status', 'aria-live': 'polite' });

  function setMode(m) {
    mode = m;
    modeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(['contado', 'credito'][i] === m)));
    creditBox.hidden = m !== 'credito';
    payments.reset(m === 'credito' ? 0 : total);
    if (m === 'credito') customer.focus();
    updateCredit();
  }

  function updateCredit() {
    const paid = payments.sum();
    status.replaceChildren();
    creditInfo.replaceChildren();
    if (mode === 'contado') {
      if (paid < total) status.append(h('p', {}, `Faltan ${money(total - paid)} para completar el total.`));
      else if (paid > total) status.append(h('p', {}, `Los pagos pasan el total por ${money(paid - total)}. Revisar los montos.`));
      return;
    }
    if (paid > total) status.append(h('p', {}, `Los pagos pasan el total por ${money(paid - total)}. Revisar los montos.`));
    const c = customer.value ? customerById(customer.value) : null;
    const credit = Math.max(0, total - paid);
    if (!c) return;
    const balance = customerBalance(c.id);
    creditInfo.append(
      summaryRow('Saldo actual', money(balance)),
      summaryRow('Límite de crédito', money(c.limit)),
      summaryRow('Pagado ahora', money(Math.min(paid, total))),
      summaryRow('Queda a crédito', money(credit), { strong: true }),
    );
    if (balance + credit > c.limit) {
      creditInfo.append(
        h(
          'p',
          { class: 'form-notice', role: 'status' },
          `Con esta venta el saldo queda en ${money(balance + credit)}, arriba del límite de ${money(c.limit)}. Se puede continuar si quien vende lo decide.`,
        ),
      );
    }
  }

  const body = h(
    'div',
    { class: 'stack' },
    h('div', { class: 'checkout-total' }, h('span', {}, 'Total a cobrar'), h('strong', { class: 'num' }, money(total))),
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Tipo de venta' }, modeButtons),
    creditBox,
    h('h3', {}, 'Pagos'),
    payments.el,
    status,
  );

  const modal = openModal({
    title: 'Cobrar',
    size: 'lg',
    body,
    submitLabel: 'Confirmar cobro',
    busyLabel: 'Guardando...',
    onSubmit: () => {
      const list = payments.collect();
      if (!list) return false;
      const paid = list.reduce((sum, p) => sum + p.amount, 0);
      let customerId = null;
      let credit = 0;
      if (mode === 'contado') {
        if (paid !== total) {
          modal.setFormError(
            paid < total
              ? `Faltan ${money(total - paid)} para completar el total.`
              : `Los pagos pasan el total por ${money(paid - total)}.`,
          );
          return false;
        }
      } else {
        if (!customer.value) {
          customerField.setError('Seleccionar el cliente que lleva la venta a crédito.');
          return false;
        }
        if (paid > total) {
          modal.setFormError(`Los pagos pasan el total por ${money(paid - total)}.`);
          return false;
        }
        customerId = customer.value;
        credit = total - paid;
      }
      const sale = registerSale({
        lines: cart.map((l) => ({ ...l })),
        totalDiscount,
        payments: list,
        change: payments.change(),
        customerId,
        credit,
      });
      setTimeout(() => {
        onDone();
        openTicket(sale);
      });
    },
  });
  if (!modal) return;
  modal.root.addEventListener('keydown', (event) => {
    if (!event.altKey) return;
    const methods = { 1: 'Efectivo', 2: 'Transferencia', 3: 'Tarjeta' };
    if (methods[event.key]) {
      event.preventDefault();
      payments.focusMethod(methods[event.key]);
    } else if (event.key === '4') {
      event.preventDefault();
      setMode('credito');
    }
  });
  payments.focus();
}

export function renderSell(container) {
  const cart = store.cart;
  store.totalDiscount ??= 0;
  const search = productSearch((item) => confirmAdd(item, () => addItem(item)));
  const linesHolder = h('div', {});
  const totals = h('div', { class: 'stack' });
  const qtyInputs = [];

  function addItem(item) {
    const existing = cart.find((l) => l.itemId === item.id && l.unitKey === (item.saleUnits?.[0].key ?? null));
    if (existing) existing.qty += 1000;
    else
      cart.push(
        item.kind === 'service'
          ? { itemId: item.id, unitKey: null, qty: 1000, price: item.price, suggested: item.price, discount: 0 }
          : { itemId: item.id, unitKey: item.saleUnits[0].key, qty: 1000, price: item.saleUnits[0].price, discount: 0 },
      );
    paint();
    toast(`${item.name} agregado`);
    search.focus();
  }

  function lineRow(line, index) {
    const item = itemById(line.itemId);
    const qtyInput = textInput({ value: formatQuantity(line.qty), inputmode: 'decimal' });
    qtyInput.setAttribute('aria-label', `Cantidad de ${item.name}`);
    qtyInputs[index] = qtyInput;
    const qtyError = h('p', { class: 'field-error', 'aria-live': 'polite' });
    const stockHint = h('p', { class: 'field-hint' });
    qtyInput.addEventListener('change', () => {
      const parsed = parseQuantity(qtyInput.value, { allowFraction: allowsFraction(item, line.unitKey) });
      if (!parsed.ok) {
        qtyError.textContent = parsed.error;
        qtyInput.setAttribute('aria-invalid', 'true');
        return;
      }
      line.qty = parsed.value;
      line.discount = discountFor(Math.round((line.price * line.qty) / 1000), line.discountRate, line.discount);
      paint();
      qtyInputs[index]?.focus();
    });
    let unitCell = h('span', { class: 'field-hint' }, item.kind === 'service' ? 'Servicio' : item.saleUnits[0].label);
    if (item.kind === 'product' && item.saleUnits.length > 1) {
      const unitSelect = createSelect({
        ariaLabel: `Unidad de ${item.name}`,
        options: item.saleUnits.map((u) => ({ value: u.key, label: u.label })),
        value: line.unitKey,
        onChange: (key) => {
          line.unitKey = key;
          line.price = unitOf(item, key).price;
          line.discount = 0;
          line.discountRate = null;
          paint();
        },
      });
      unitCell = unitSelect.el;
    }
    if (item.kind === 'product') {
      const base = Math.round((line.qty * unitOf(item, line.unitKey).factor) / 1000);
      const stock = stockOf(item);
      if (base > stock) {
        stockHint.textContent = `Hay ${qty(Math.max(stock, 0), item.baseUnit)}. Lo que falta se registra como venta sin existencia.`;
      }
    }
    let priceCell = h('span', { class: 'num' }, money(line.price));
    if (item.kind === 'service') {
      const priceInput = textInput({ value: centsToPlain(line.price), inputmode: 'decimal' });
      priceInput.setAttribute('aria-label', `Precio de ${item.name}`);
      const priceError = h('p', { class: 'field-error', 'aria-live': 'polite' });
      priceInput.addEventListener('change', () => {
        const parsed = parseMoney(priceInput.value);
        if (!parsed.ok || parsed.value === 0) {
          priceError.textContent = parsed.ok ? 'El precio tiene que ser mayor que 0.' : parsed.error;
          priceInput.setAttribute('aria-invalid', 'true');
          return;
        }
        line.price = parsed.value;
        line.discount = discountFor(Math.round((line.price * line.qty) / 1000), line.discountRate, line.discount);
        paint();
      });
      priceCell = h(
        'div',
        { class: 'cell-stack price-cell' },
        priceInput,
        h('p', { class: 'field-hint' }, `Sugerido ${money(line.suggested)}`),
        priceError,
      );
    }
    return h(
      'tr',
      {},
      h(
        'td',
        { 'data-label': 'Producto o servicio' },
        h(
          'div',
          { class: 'cell-stack line-name' },
          h('span', { class: 'cell-title' }, item.name),
          item.kind === 'product' ? stockChip(item) : null,
        ),
      ),
      h('td', { 'data-label': 'Cantidad' }, h('div', { class: 'cell-stack qty-cell' }, qtyInput, unitCell, qtyError, stockHint)),
      h('td', { 'data-label': 'Precio' }, priceCell),
      h(
        'td',
        { 'data-label': 'Total', class: 'num' },
        h(
          'div',
          { class: 'cell-stack' },
          h('strong', {}, money(lineTotal(line))),
          line.discount ? h('span', { class: 'field-hint' }, `Descuento -${money(line.discount)}`) : null,
        ),
      ),
      h(
        'td',
        {},
        h(
          'div',
          { class: 'cell-actions line-actions' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              onclick: () =>
                discountModal({
                  title: `Descuento a ${item.name}`,
                  base: Math.round((line.price * line.qty) / 1000),
                  onApply: (cents, rate) => {
                    line.discount = cents;
                    line.discountRate = rate;
                    paint();
                  },
                }),
            },
            line.discount ? 'Cambiar descuento' : 'Descuento',
            h('span', { class: 'visually-hidden' }, ` a ${item.name}`),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              onclick: () => {
                cart.splice(index, 1);
                paint();
                search.focus();
              },
            },
            'Quitar',
            h('span', { class: 'visually-hidden' }, ` ${item.name}`),
          ),
        ),
      ),
    );
  }

  function paint() {
    qtyInputs.length = 0;
    if (!cart.length) {
      store.totalDiscount = 0;
      store.totalDiscountRate = null;
      linesHolder.replaceChildren(emptyState('La venta está vacía. Buscar un producto o servicio por nombre o código para agregarlo.'));
    } else {
      linesHolder.replaceChildren(
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'responsive sale-lines' },
            h('caption', { class: 'visually-hidden' }, 'Líneas de la venta'),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Producto o servicio', 'Cantidad', 'Precio', 'Total', ''].map((label, i) =>
                  h('th', { scope: 'col', class: i === 3 ? 'num' : null }, label),
                ),
              ),
            ),
            h('tbody', {}, cart.map(lineRow)),
          ),
        ),
      );
    }
    const subtotal = cart.reduce((sum, l) => sum + lineTotal(l), 0);
    store.totalDiscount = discountFor(subtotal, store.totalDiscountRate, store.totalDiscount);
    const total = subtotal - store.totalDiscount;
    const lineDiscounts = cart.reduce((sum, l) => sum + l.discount, 0);
    totals.replaceChildren(
      summaryRow('Subtotal', money(subtotal + lineDiscounts)),
      summaryRow('Descuentos', `-${money(lineDiscounts + store.totalDiscount)}`),
      h('div', { class: 'sale-total' }, h('span', {}, 'Total'), h('strong', { class: 'num' }, money(total))),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-large',
          disabled: !cart.length,
          onclick: checkout,
        },
        'Cobrar (F8)',
      ),
      h(
        'div',
        { class: 'actions-row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            disabled: !cart.length,
            onclick: () =>
              discountModal({
                title: 'Descuento al total',
                base: subtotal,
                onApply: (cents, rate) => {
                  store.totalDiscount = cents;
                  store.totalDiscountRate = rate;
                  paint();
                },
              }),
          },
          'Descuento al total',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small',
            disabled: !cart.length,
            onclick: () => {
              cart.length = 0;
              paint();
              search.focus();
            },
          },
          'Vaciar venta',
        ),
      ),
    );
  }

  function checkout() {
    if (!cart.length) return;
    // Una cantidad o un precio con error todavía no se aplicó a la línea: se cobra solo después de corregirlo.
    const invalid = linesHolder.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    if (store.cash.closed) {
      toast(CASH_CLOSED, { type: 'error' });
      return;
    }
    const go = () =>
      openCheckout({
        cart,
        totalDiscount: store.totalDiscount,
        onDone: () => {
          cart.length = 0;
          store.totalDiscount = 0;
          store.totalDiscountRate = null;
          paint();
        },
      });
    if (!store.cash.open) openCashModal(go);
    else go();
  }

  function onKeys(event) {
    if (document.querySelector('.modal-backdrop')) return;
    if (event.key === 'F2') {
      event.preventDefault();
      search.focus();
    } else if (event.key === 'F4') {
      event.preventDefault();
      const last = qtyInputs[qtyInputs.length - 1];
      last?.focus();
      last?.select();
    } else if (event.key === 'F8') {
      event.preventDefault();
      checkout();
    }
  }

  container.replaceChildren(
    pageHead('Vender', `Hoy ${TODAY}`),
    tabs('nueva'),
    h(
      'div',
      { class: 'sale-grid' },
      h('section', { class: 'panel stack', 'aria-label': 'Venta' }, search.el, linesHolder),
      h(
        'aside',
        { class: 'sale-side' },
        h('section', { class: 'panel', 'aria-label': 'Total de la venta' }, totals),
        h('section', { class: 'panel shortcuts' }, h('h2', {}, 'Atajos de teclado'), shortcutList()),
      ),
    ),
  );
  paint();
  search.focus();
  document.addEventListener('keydown', onKeys);
  return () => document.removeEventListener('keydown', onKeys);
}

// Devolver o anular mueve la caja de hoy: con la caja cerrada se bloquea igual que Cobrar.
const whenCashOpen = (fn) => () => {
  if (store.cash.closed) toast(CASH_CLOSED, { type: 'error' });
  else fn();
};

function saleDetail(sale, refresh) {
  const customer = sale.customerId ? customerById(sale.customerId) : null;
  const returnable = sale.status === 'activa' && sale.lines.some((l) => itemById(l.itemId).kind === 'product' && (l.returned ?? 0) < l.qty);
  const next = (fn) => () => {
    modal.close();
    setTimeout(fn);
  };
  const modal = openModal({
    title: `Venta ${sale.number}`,
    size: 'lg',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'dl',
        { class: 'summary' },
        h('div', {}, h('dt', {}, 'Fecha y hora'), h('dd', {}, sale.at)),
        h('div', {}, h('dt', {}, 'Atendió'), h('dd', {}, sale.user)),
        h('div', {}, h('dt', {}, 'Total'), h('dd', {}, money(saleTotal(sale)))),
        customer ? h('div', {}, h('dt', {}, 'A crédito'), h('dd', {}, `${money(saleCredit(sale))}, ${customer.name}`)) : null,
      ),
      sale.status === 'anulada' ? h('p', { class: 'form-notice' }, `Anulada. Motivo: ${sale.voidReason}.`) : null,
      (sale.returns ?? []).map((r) =>
        h(
          'p',
          { class: 'muted small' },
          `Devolución ${r.at}: ${money(r.amount)}${r.toCredit ? `, ${money(r.toCredit)} rebajados del crédito` : ''}. Motivo: ${r.reason}.`,
        ),
      ),
      sale.status === 'activa' && sale.returns?.length ? h('p', { class: 'form-notice' }, VOID_WITH_RETURNS) : null,
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'responsive' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Producto o servicio', 'Cantidad', 'Precio', 'Descuento', 'Total'].map((l, i) =>
                h('th', { scope: 'col', class: i >= 2 ? 'num' : null }, l),
              ),
            ),
          ),
          h(
            'tbody',
            {},
            sale.lines.map((l) =>
              h(
                'tr',
                {},
                h(
                  'td',
                  { 'data-label': 'Producto o servicio' },
                  lineLabel(l),
                  l.returned ? h('span', { class: 'muted small' }, ` (devuelto ${formatQuantity(l.returned)})`) : null,
                ),
                h('td', { 'data-label': 'Cantidad' }, formatQuantity(l.qty)),
                h(
                  'td',
                  { 'data-label': 'Precio', class: 'num' },
                  money(l.price),
                  l.suggested && l.suggested !== l.price ? h('span', { class: 'muted small' }, ` (sugerido ${money(l.suggested)})`) : null,
                ),
                h('td', { 'data-label': 'Descuento', class: 'num' }, l.discount ? `-${money(l.discount)}` : ''),
                h('td', { 'data-label': 'Total', class: 'num' }, money(lineTotal(l))),
              ),
            ),
          ),
        ),
      ),
      h(
        'p',
        {},
        'Pagos: ',
        sale.payments.length ? sale.payments.map((p) => `${p.method} ${money(p.amount)}`).join(', ') : 'ninguno en el momento',
      ),
      sale.status === 'activa'
        ? h(
            'div',
            { class: 'actions-row' },
            h('button', { type: 'button', class: 'btn', onclick: next(() => openTicket(sale, { reprint: true })) }, 'Reimprimir ticket'),
            returnable
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn',
                    onclick: whenCashOpen(
                      next(() =>
                        store.cash.open ? returnModal(sale, refresh) : openCashModal(() => returnModal(sale, refresh), 'devolver'),
                      ),
                    ),
                  },
                  'Registrar devolución',
                )
              : null,
            sale.returns?.length
              ? null
              : h(
                  'button',
                  { type: 'button', class: 'btn btn-danger', onclick: whenCashOpen(next(() => voidModal(sale, refresh))) },
                  'Anular venta',
                ),
          )
        : null,
    ),
  });
}

function voidModal(sale, refresh) {
  const reason = textArea({ maxlength: 200 });
  const reasonField = field({ label: 'Motivo', control: reason, hint: 'Queda en la auditoría junto con el usuario y la hora.' });
  openModal({
    title: `Anular la venta ${sale.number}`,
    size: 'sm',
    danger: true,
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        `Los productos vuelven al inventario${sale.customerId ? ' y el monto a crédito se quita del saldo del cliente' : ''}. La venta no se borra: queda marcada como anulada.`,
      ),
      reasonField.el,
    ),
    submitLabel: 'Anular venta',
    onSubmit: () => {
      if (!reason.value.trim()) {
        reasonField.setError('Ingresar el motivo de la anulación.');
        return false;
      }
      voidSale(sale, reason.value.trim());
      toast(`Venta ${sale.number} anulada`);
      setTimeout(refresh);
    },
  });
}

function returnModal(sale, refresh) {
  const rows = sale.lines
    .filter((l) => itemById(l.itemId).kind === 'product' && (l.returned ?? 0) < l.qty)
    .map((line) => {
      const max = line.qty - (line.returned ?? 0);
      const allowFraction = allowsFraction(itemById(line.itemId), line.unitKey);
      const check = createCheckbox({ label: lineLabel(line) });
      const input = textInput({ value: formatQuantity(max), inputmode: 'decimal' });
      const f = field({ label: `Cantidad a devolver, hasta ${formatQuantity(max)}`, control: input });
      return { line, max, allowFraction, check, input, f };
    });
  const reason = textArea({ maxlength: 200 });
  const reasonField = field({ label: 'Motivo', control: reason });
  const amountLine = h('div', { 'aria-live': 'polite' });
  const listError = h('p', { class: 'field-error', 'aria-live': 'polite' });

  function compute() {
    const valid = rows
      .filter((r) => r.check.checked)
      .map((r) => ({ line: r.line, p: parseQuantity(r.input.value, { allowFraction: r.allowFraction }), max: r.max }))
      .filter(({ p, max }) => p.ok && p.value <= max)
      .map(({ line, p }) => ({ line, qty: p.value }));
    const { amount, toCredit, cash } = previewReturn(sale, valid);
    amountLine.replaceChildren(
      ...[
        summaryRow('Monto devuelto', money(amount), { strong: true }),
        sale.customerId ? summaryRow('Se rebaja del crédito', money(toCredit)) : null,
        summaryRow('Sale de la caja de hoy', money(cash)),
      ].filter(Boolean),
    );
  }

  const modal = openModal({
    title: `Devolución de la venta ${sale.number}`,
    size: 'lg',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        sale.customerId
          ? 'Marcar los productos que se devuelven. Vuelven al inventario. El monto se rebaja primero de lo que el cliente debe de esta venta, y solo el resto sale de la caja del día.'
          : 'Marcar los productos que se devuelven. Vuelven al inventario y el monto, con su parte del descuento, sale de la caja del día.',
      ),
      rows.map((r) => h('div', { class: 'return-row' }, r.check.el, r.f.el)),
      listError,
      reasonField.el,
      amountLine,
    ),
    submitLabel: 'Registrar devolución',
    onSubmit: () => {
      let ok = true;
      const returned = [];
      listError.textContent = '';
      for (const r of rows) {
        r.f.setError('');
        if (!r.check.checked) continue;
        const p = parseQuantity(r.input.value, { allowFraction: r.allowFraction });
        if (!p.ok) {
          r.f.setError(p.error);
          ok = false;
        } else if (p.value > r.max) {
          r.f.setError(`Se pueden devolver hasta ${formatQuantity(r.max)}.`);
          ok = false;
        } else returned.push({ line: r.line, qty: p.value });
      }
      if (ok && !returned.length) {
        listError.textContent = 'Marcar al menos un producto para devolver.';
        ok = false;
      }
      if (!reason.value.trim()) {
        reasonField.setError('Ingresar el motivo de la devolución.');
        ok = false;
      } else reasonField.setError('');
      if (!ok) return false;
      registerReturn(sale, returned, reason.value.trim());
      toast('Devolución registrada');
      setTimeout(refresh);
    },
  });
  modal?.root.addEventListener('input', compute);
  modal?.root.addEventListener('click', () => setTimeout(compute));
  compute();
}

export function renderSales(container, { refresh }) {
  const state = listState('ventas');
  const number = textInput({ value: state.number ?? '', placeholder: 'P-000121' });
  const date = createDatePicker({ value: state.date ?? '', today: TODAY, label: 'Fecha', onChange: () => apply() });
  const holder = h('div', {});

  function apply() {
    state.number = number.value.trim();
    state.date = date.value;
    state.page = 1;
    paint();
  }

  function paint() {
    const n = normalizeText(state.number ?? '');
    const rows = sales
      .filter((s) => (!n || normalizeText(s.number).includes(n)) && (!state.date || s.at.startsWith(state.date)))
      .sort((a, b) => b.at.localeCompare(a.at));
    holder.replaceChildren(
      pagedTable({
        state,
        caption: 'Ventas registradas',
        rows,
        empty: emptyState('Ninguna venta coincide con la búsqueda. Revisar el número o quitar la fecha.'),
        onRowClick: (sale) => saleDetail(sale, refresh),
        columns: [
          {
            label: 'Número',
            render: (s) =>
              h('button', { type: 'button', class: 'btn-link cell-title link-button', onclick: () => saleDetail(s, refresh) }, s.number),
          },
          { label: 'Fecha y hora', render: (s) => s.at },
          { label: 'Atendió', render: (s) => s.user },
          { label: 'Cliente a crédito', render: (s) => (s.customerId ? customerById(s.customerId).name : '') },
          { label: 'Total', num: true, render: (s) => money(saleTotal(s)) },
          {
            label: 'Estado',
            render: (s) =>
              s.status === 'anulada'
                ? h('span', { class: 'chip chip-expired' }, 'Anulada')
                : s.returns
                  ? h('span', { class: 'chip chip-neutral' }, 'Con devolución')
                  : h('span', { class: 'chip chip-green' }, 'Activa'),
          },
        ],
      }),
    );
  }

  number.addEventListener('input', () => apply());
  container.replaceChildren(
    pageHead('Vender', `Hoy ${TODAY}`),
    tabs('registradas'),
    h(
      'section',
      { class: 'panel' },
      h(
        'div',
        { class: 'toolbar' },
        field({ label: 'Buscar por número', control: number, className: 'field-search' }).el,
        field({ label: 'Fecha', control: date }).el,
      ),
      holder,
    ),
  );
  paint();
}
