// Pago mixto: una fila por método, con el cambio calculado en efectivo. Lo usan el cobro y el abono.
import { h } from '../../../inventario-temporal/public/js/ui/dom.js';
import { createSelect } from '../../../inventario-temporal/public/js/ui/select.js';
import { field, textInput } from '../../../inventario-temporal/public/js/ui/field.js';
import { centsToPlain, parseMoney } from '../../../inventario-temporal/public/js/shared/money.js';
import { money, summaryRow } from './ui.js';

export const METHODS = ['Efectivo', 'Transferencia', 'Tarjeta'];

export function createPaymentsEditor({ initialAmount, onChange }) {
  const rows = [];
  let ready = false;
  const list = h('div', { class: 'stack' });
  const changeLine = h('div', { class: 'change-line', 'aria-live': 'polite' });
  const addButton = h('button', { type: 'button', class: 'btn btn-small', onclick: () => addRow() }, 'Agregar otro método');

  function addRow(method = METHODS.find((m) => !rows.some((r) => r.method.value === m)), amount = '') {
    if (!method) return;
    const row = {};
    row.method = createSelect({
      ariaLabel: 'Método de pago',
      options: METHODS.map((m) => ({ value: m, label: m })),
      value: method,
      onChange: () => render(),
    });
    row.amount = textInput({ value: amount, inputmode: 'decimal' });
    row.received = textInput({ inputmode: 'decimal' });
    row.amountField = field({ label: 'Monto', control: row.amount });
    row.receivedField = field({ label: 'Efectivo recibido', control: row.received, hint: 'Para calcular el cambio.' });
    row.remove = h('button', { type: 'button', class: 'btn btn-small btn-link', onclick: () => removeRow(row) }, 'Quitar');
    row.el = h(
      'div',
      { class: 'pay-row' },
      field({ label: 'Método', control: row.method }).el,
      row.amountField.el,
      row.receivedField.el,
      row.remove,
    );
    row.amount.addEventListener('input', () => update());
    row.received.addEventListener('input', () => update());
    rows.push(row);
    render();
    return row;
  }

  function removeRow(row) {
    rows.splice(rows.indexOf(row), 1);
    render();
  }

  function render() {
    list.replaceChildren(...rows.map((r) => r.el));
    rows.forEach((r) => {
      r.receivedField.el.hidden = r.method.value !== 'Efectivo';
      r.remove.hidden = rows.length === 1;
    });
    addButton.hidden = rows.length >= METHODS.length;
    update();
  }

  function parsed() {
    return rows.map((r) => ({ row: r, method: r.method.value, amount: parseMoney(r.amount.value, { required: false }) }));
  }

  function update() {
    const cash = rows.find((r) => r.method.value === 'Efectivo' && !r.receivedField.el.hidden);
    changeLine.replaceChildren();
    if (cash) {
      const amount = parseMoney(cash.amount.value, { required: false });
      const received = parseMoney(cash.received.value, { required: false });
      if (amount.ok && received.ok && amount.value !== null && received.value !== null && received.value >= amount.value) {
        changeLine.append(summaryRow('Cambio', money(received.value - amount.value), { strong: true }));
      }
    }
    if (ready) onChange?.();
  }

  // Devuelve los pagos válidos, o null después de marcar el error junto a cada campo.
  function collect() {
    let ok = true;
    const methods = new Set();
    const result = [];
    for (const { row, method, amount } of parsed()) {
      row.amountField.setError('');
      row.receivedField.setError('');
      if (!amount.ok) {
        row.amountField.setError(amount.error);
        ok = false;
        continue;
      }
      if (amount.value === null || amount.value === 0) {
        if (rows.length > 1) {
          row.amountField.setError('Ingresar el monto o quitar este método.');
          ok = false;
        }
        continue;
      }
      if (methods.has(method)) {
        row.amountField.setError('Este método ya está en otra fila. Juntar los montos en una sola.');
        ok = false;
      }
      methods.add(method);
      if (method === 'Efectivo' && row.received.value.trim() !== '') {
        const received = parseMoney(row.received.value);
        if (!received.ok) {
          row.receivedField.setError(received.error);
          ok = false;
        } else if (received.value < amount.value) {
          row.receivedField.setError(`El efectivo recibido no alcanza: faltan ${money(amount.value - received.value)}.`);
          ok = false;
        }
      }
      result.push({ method, amount: amount.value });
    }
    return ok ? result : null;
  }

  // Cambio que se entrega: efectivo recibido menos el monto en efectivo, o 0 si no se escribió lo recibido.
  function change() {
    const cash = rows.find((r) => r.method.value === 'Efectivo');
    if (!cash) return 0;
    const amount = parseMoney(cash.amount.value, { required: false });
    const received = parseMoney(cash.received.value, { required: false });
    if (!amount.ok || !received.ok || amount.value === null || received.value === null) return 0;
    return Math.max(received.value - amount.value, 0);
  }

  function sum() {
    return parsed().reduce((total, p) => total + (p.amount.ok && p.amount.value ? p.amount.value : 0), 0);
  }

  addRow('Efectivo', initialAmount ? centsToPlain(initialAmount) : '');
  ready = true;

  return {
    el: h('div', { class: 'stack' }, list, addButton, changeLine),
    collect,
    change,
    sum,
    focus: () => rows[0]?.amount.focus(),
    // Error junto al monto de la primera fila, para lo que collect no puede saber, como un abono en 0.
    setAmountError(message) {
      rows[0]?.amountField.setError(message);
      rows[0]?.amount.focus();
    },
    // Deja una sola fila de efectivo con el monto dado, o vacía. El cobro lo usa al cambiar entre contado y crédito.
    reset(amount) {
      rows.splice(0, rows.length);
      addRow('Efectivo', amount ? centsToPlain(amount) : '');
    },
    // Atajos del cobro: Alt+1, Alt+2 y Alt+3 llevan al monto de ese método, y lo agregan si no está.
    focusMethod(method) {
      const row = rows.find((r) => r.method.value === method) ?? addRow(method);
      row?.amount.focus();
      row?.amount.select();
    },
  };
}
