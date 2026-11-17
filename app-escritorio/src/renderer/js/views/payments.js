// Pago mixto: una fila por método, con el efectivo recibido y el cambio. Lo usa el cobro y, en la Fase 6, el abono.
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { formatMoney } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { METHOD_ORDER, PAYMENT_METHODS } from '../shared/sales.js';

export function createPaymentsEditor({ total }) {
  const rows = [];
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
    row.amountField = field({ label: 'Monto (L)', control: row.amount });
    row.receivedField = field({ label: 'Efectivo recibido (L)', control: row.received, hint: 'Opcional, para calcular el cambio.' });
    row.methodField = field({ label: 'Método', control: row.method });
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
    for (const row of rows) {
      row.method.setOptions(free(row.method.value).map((m) => ({ value: m, label: PAYMENT_METHODS[m] })));
      row.receivedField.el.hidden = row.method.value !== 'cash';
      row.remove.hidden = rows.length === 1;
    }
    list.replaceChildren(...rows.map((r) => r.el));
    add.hidden = rows.length >= METHOD_ORDER.length;
    update();
  }

  // Mientras no se escriba en el primer método, este toma lo que falta para el total, y basta con escribir los otros.
  function fillFirst() {
    const first = rows[0];
    if (first.typed) return;
    const others = rows.slice(1).reduce((sum, r) => {
      const a = amountOf(r);
      return sum + (a.ok && a.value ? a.value : 0);
    }, 0);
    first.amount.value = total > others ? centsToPlain(total - others) : '';
  }

  const amountOf = (row) => parseMoney(row.amount.value, { required: false });
  const cashRow = () => rows.find((r) => r.method.value === 'cash');

  function update() {
    const paid = rows.reduce((sum, r) => {
      const a = amountOf(r);
      return sum + (a.ok && a.value ? a.value : 0);
    }, 0);
    status.textContent =
      paid < total
        ? `Faltan ${formatMoney(total - paid)} para completar el total.`
        : paid > total
          ? `Los pagos pasan el total por ${formatMoney(paid - total)}. Revisar los montos.`
          : '';
    const cash = cashRow();
    const amount = cash ? amountOf(cash) : null;
    const received = cash ? parseMoney(cash.received.value, { required: false }) : null;
    const ready = amount?.ok && received?.ok && amount.value !== null && received.value !== null && received.value >= amount.value;
    change.replaceChildren(
      ...(ready ? [h('span', {}, 'Cambio'), h('strong', { class: 'num' }, formatMoney(received.value - amount.value))] : []),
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
    for (const row of rows) {
      const amount = amountOf(row);
      const problem = !amount.ok
        ? amount.error
        : !amount.value && (rows.length > 1 || total > 0)
          ? rows.length > 1
            ? 'Ingresar el monto o quitar este método.'
            : 'Ingresar el monto.'
          : '';
      mark(row.amountField, row.amount, problem);
      if (!problem && amount.value) payments.push({ method: row.method.value, amountCents: amount.value });
      row.receivedField.setError('');
    }
    let cashReceivedCents = null;
    const cash = cashRow();
    if (cash && cash.received.value.trim()) {
      const received = parseMoney(cash.received.value);
      const amount = amountOf(cash);
      if (!received.ok) mark(cash.receivedField, cash.received, received.error);
      else if (amount.ok && amount.value && received.value < amount.value) {
        mark(cash.receivedField, cash.received, `El efectivo recibido no alcanza: faltan ${formatMoney(amount.value - received.value)}.`);
      } else cashReceivedCents = received.value;
    }
    const paid = payments.reduce((sum, p) => sum + p.amountCents, 0);
    if (!first && paid !== total) mark(rows[0].amountField, rows[0].amount, status.textContent);
    if (first) {
      first.focus();
      return null;
    }
    return { payments, cashReceivedCents };
  }

  // Un aviso de la capa de datos que nombra un pago, o el efectivo recibido, va junto a ese campo.
  function showError(error) {
    const match = /^payments\.(\d+)\.amountCents$/.exec(error.field ?? '');
    const target =
      error.field === 'cashReceivedCents'
        ? cashRow() && { f: cashRow().receivedField, input: cashRow().received }
        : error.field === 'payments'
          ? { f: rows[0].amountField, input: rows[0].amount }
          : match && rows[Number(match[1])] && { f: rows[Number(match[1])].amountField, input: rows[Number(match[1])].amount };
    if (!target) return false;
    target.f.setError(error.message);
    target.input.focus();
    return true;
  }

  addRow('cash', total ? centsToPlain(total) : '');

  return {
    el: h('div', { class: 'stack' }, list, add, status, change),
    collect,
    showError,
    focus: () => {
      rows[0].amount.focus();
      rows[0].amount.select();
    },
    // Alt+1, Alt+2 y Alt+3 llevan al monto de ese método, y lo agregan si no está.
    focusMethod(method) {
      const row = rows.find((r) => r.method.value === method) ?? addRow(method);
      row?.amount.focus();
      row?.amount.select();
    },
  };
}
