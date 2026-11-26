// Pago mixto: una fila por método, con el efectivo recibido y el cambio. Lo usan el cobro, la venta a crédito y el abono.
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { formatMoney } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { METHOD_ORDER, PAYMENT_METHODS } from '../shared/sales.js';

// Cada monto lleva su método en la etiqueta: con varias filas, el lector de pantalla las distingue.
export const AMOUNT_LABELS = { cash: 'Monto en efectivo (L)', transfer: 'Monto por transferencia (L)', card: 'Monto con tarjeta (L)' };
const METHOD_WORDS = { cash: 'efectivo', transfer: 'transferencia', card: 'tarjeta' };

const amountOf = (row) => parseMoney(row.amount.value, { required: false });
const sumOf = (rows) =>
  rows.reduce((sum, r) => {
    const a = amountOf(r);
    return sum + (a.ok && a.value ? a.value : 0);
  }, 0);
const shortBy = (received, amount) => `El efectivo recibido no alcanza: faltan ${formatMoney(amount - received)}.`;

// Con open, total es el máximo y no hace falta llegar a él: en una venta a crédito lo que falta queda fiado, y en un abono
// lo que no se paga sigue debiéndose. open: { rest(cents) -> texto de lo que falta, over(cents) -> aviso si pasa,
// empty -> aviso sin monto, o null si se acepta pagar 0 }. onChange avisa cada cambio de lo pagado.
// setOpen cambia de modo sin perder lo escrito, como al marcar o quitar el crédito en el cobro.
// Con ignoreEmptyRows, una fila sin monto ni efectivo recibido no se manda ni se marca si otra fila tiene monto (el abono).
export function createPaymentsEditor({ total, open: initialOpen = null, onChange = () => {}, ignoreEmptyRows = false }) {
  let open = initialOpen;
  const rows = [];
  // Filas en el orden de los pagos que se mandaron, para ubicar un aviso "payments.N" de la capa de datos.
  let sent = [];
  const list = h('div', { class: 'stack' });
  const status = h('p', { class: 'checkout-status', 'aria-live': 'polite' });
  const change = h('p', { class: 'sale-change', 'aria-live': 'polite' });
  const add = h('button', { type: 'button', class: 'btn btn-small', onclick: () => addRow()?.amount.focus() }, 'Agregar otro método');

  const free = (except = null) => METHOD_ORDER.filter((m) => m === except || !rows.some((r) => r.method.value === m));

  function addRow(method = free()[0], amount = '') {
    if (!method) return null;
    const row = {};
    row.method = createSelect({
      ariaLabel: 'Método de pago',
      options: [{ value: method, label: PAYMENT_METHODS[method] }],
      value: method,
      onChange: () => render(),
    });
    row.amount = textInput({ inputmode: 'decimal', maxlength: 18, value: amount });
    row.received = textInput({ inputmode: 'decimal', maxlength: 18 });
    row.amountField = field({ label: AMOUNT_LABELS[method], control: row.amount });
    row.receivedField = field({ label: 'Efectivo recibido (L)', control: row.received, hint: 'Opcional, para calcular el cambio.' });
    row.methodField = field({ label: 'Método', control: row.method });
    row.removeName = h('span', { class: 'visually-hidden' });
    row.remove = h(
      'button',
      {
        type: 'button',
        class: 'btn btn-small',
        onclick: () => {
          rows.splice(rows.indexOf(row), 1);
          fillFirst();
          render();
          rows[0].amount.focus();
        },
      },
      'Quitar método',
      row.removeName,
    );
    row.el = h('div', { class: 'pay-row' }, row.methodField.el, row.amountField.el, row.receivedField.el, row.remove);
    row.amount.addEventListener('input', () => {
      row.typed = true;
      fillFirst();
      update();
    });
    row.received.addEventListener('input', update);
    rows.push(row);
    render();
    return row;
  }

  function render() {
    rows.forEach((row, i) => {
      row.method.setOptions(free(row.method.value).map((m) => ({ value: m, label: PAYMENT_METHODS[m] })));
      row.method.trigger.setAttribute('aria-label', `Método del pago ${i + 1}`);
      row.amountField.setLabel(AMOUNT_LABELS[row.method.value]);
      row.removeName.textContent = ` ${METHOD_WORDS[row.method.value]}`;
      row.receivedField.el.hidden = row.method.value !== 'cash';
      row.remove.hidden = rows.length === 1;
    });
    list.replaceChildren(...rows.map((r) => r.el));
    add.hidden = rows.length >= METHOD_ORDER.length;
    update();
  }

  // Mientras no se escriba en el primer método, este toma lo que falta para el total, y basta con escribir los otros.
  function fillFirst() {
    const first = rows[0];
    if (first.typed || open) return;
    const others = sumOf(rows.slice(1));
    first.amount.value = total > others ? centsToPlain(total - others) : '';
  }

  const cashRow = () => rows.find((r) => r.method.value === 'cash');

  // Lleva al monto de ese método, y lo agrega si no está.
  function focusMethod(method) {
    const row = rows.find((r) => r.method.value === method) ?? addRow(method);
    row?.amount.focus();
    row?.amount.select();
  }

  function update() {
    const paid = sumOf(rows);
    onChange(paid);
    status.textContent = open
      ? paid > total
        ? open.over(paid - total)
        : open.rest(total - paid)
      : paid < total
        ? `Faltan ${formatMoney(total - paid)} para completar el total.`
        : paid > total
          ? `Los pagos pasan el total por ${formatMoney(paid - total)}. Revisar los montos.`
          : '';
    const cash = cashRow();
    const amount = cash ? amountOf(cash) : null;
    const received = cash ? parseMoney(cash.received.value, { required: false }) : null;
    const both = amount?.ok && received?.ok && amount.value !== null && received.value !== null;
    // Lo recibido que no alcanza se avisa mientras se escribe, antes de confirmar.
    if (cash) cash.receivedField.setError(both && received.value < amount.value ? shortBy(received.value, amount.value) : '');
    change.replaceChildren(
      ...(both && received.value >= amount.value
        ? [h('span', {}, 'Cambio'), h('strong', { class: 'num' }, formatMoney(received.value - amount.value))]
        : []),
    );
  }

  // Revisa cada fila y marca el aviso junto a su campo (RD-22). Devuelve { payments, cashReceivedCents } o null.
  function collect() {
    let first = null;
    const mark = (f, input, message) => {
      f.setError(message);
      if (message && !first) first = input;
    };
    const payments = [];
    sent = [];
    const isBlank = (row) => !row.amount.value.trim() && (row.method.value !== 'cash' || !row.received.value.trim());
    const skipBlank = ignoreEmptyRows && rows.some((r) => !isBlank(r));
    for (const row of rows) {
      const amount = amountOf(row);
      const problem =
        skipBlank && isBlank(row)
          ? ''
          : !amount.ok
            ? amount.error
            : !amount.value && rows.length > 1
              ? 'Ingresar el monto o quitar este método.'
              : !amount.value && (open ? open.empty : total > 0)
                ? (open?.empty ?? 'Ingresar el monto.')
                : '';
      mark(row.amountField, row.amount, problem);
      if (!problem && amount.value) {
        payments.push({ method: row.method.value, amountCents: amount.value });
        sent.push(row);
      }
      row.receivedField.setError('');
    }
    let cashReceivedCents = null;
    const cash = cashRow();
    if (cash && cash.received.value.trim()) {
      const received = parseMoney(cash.received.value);
      const amount = amountOf(cash);
      if (!received.ok) mark(cash.receivedField, cash.received, received.error);
      else if (amount.ok && amount.value && received.value < amount.value) {
        mark(cash.receivedField, cash.received, shortBy(received.value, amount.value));
      } else cashReceivedCents = received.value;
    }
    const paid = payments.reduce((sum, p) => sum + p.amountCents, 0);
    if (!first && (open ? paid > total : paid !== total)) mark(rows[0].amountField, rows[0].amount, status.textContent);
    if (first) {
      first.focus();
      return null;
    }
    return { payments, cashReceivedCents };
  }

  // Un aviso de la capa de datos que nombra un pago, o el efectivo recibido, va junto a ese campo.
  function showError(error) {
    const match = /^payments\.(\d+)\.amountCents$/.exec(error.field ?? '');
    const row = match ? sent[Number(match[1])] : error.field === 'payments' ? rows[0] : null;
    const target =
      error.field === 'cashReceivedCents'
        ? cashRow() && { f: cashRow().receivedField, input: cashRow().received }
        : row && { f: row.amountField, input: row.amount };
    if (!target) return false;
    target.f.setError(error.message);
    target.input.focus();
    return true;
  }

  addRow('cash', total && !open ? centsToPlain(total) : '');

  return {
    el: h('div', { class: 'stack' }, list, add, status, change),
    collect,
    showError,
    paid: () => sumOf(rows),
    focus: () => {
      rows[0].amount.focus();
      rows[0].amount.select();
    },
    focusMethod,
    // Alt+1, Alt+2 y Alt+3 en la ventana: devuelve true si la tecla era de un método.
    handleKey(event) {
      const method = event.altKey && METHOD_ORDER[Number(event.key) - 1];
      if (!method) return false;
      event.preventDefault();
      focusMethod(method);
      return true;
    },
    setOpen(next) {
      open = next;
      const first = rows[0];
      // Sin nada escrito a mano, la primera fila vuelve a lo de cada modo: vacía con open, o el total en un cobro normal.
      if (!rows.some((r) => r.amount.value.trim()) || !first.typed) {
        first.typed = false;
        if (open) first.amount.value = '';
        else fillFirst();
      }
      for (const row of rows) row.amountField.setError('');
      update();
    },
  };
}
