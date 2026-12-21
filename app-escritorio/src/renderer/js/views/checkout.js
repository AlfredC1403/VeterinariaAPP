// Ventana Cobrar: uno o varios métodos que suman el total o, a crédito, lo que se paga en el momento y el cliente que
// debe el resto (plan, Fases 5 y 6).
import { h } from '../ui/dom.js';
import { fitMoney } from '../ui/fit-money.js';
import { field } from '../ui/field.js';
import { createCheckbox } from '../ui/checkbox.js';
import { createSearchBox } from '../ui/search-box.js';
import { openModal } from '../ui/modal.js';
import { ApiError, call } from '../api.js';
import { formatMoney } from '../shared/format.js';
import { balanceText, CREDIT_OVER_LIMIT, NOTHING_ON_CREDIT, overLimitMessage, owesText } from '../shared/credit.js';
import { createPaymentsEditor } from './payments.js';

const PICK_CUSTOMER = 'Elegir el cliente de la búsqueda, por su nombre o identidad.';
const ACCEPT_LIMIT = 'Marcar la casilla para vender pasando el límite, o pagar más en el momento.';
const NO_CUSTOMER_MATCH = 'Ningún cliente activo coincide. Revisar el nombre o la identidad.';
// Con el crédito marcado, lo que no se paga en el momento queda a cuenta del cliente.
const CREDIT_MODE = {
  rest: (cents) => (cents ? `Queda a crédito: ${formatMoney(cents)}.` : NOTHING_ON_CREDIT),
  over: (cents) => `Los pagos pasan el total por ${formatMoney(cents)}. Revisar los montos.`,
  empty: null,
};

const customerOption = (c) => ({
  value: c.id,
  label: c.name,
  detail: c.identity ?? '',
  meta: owesText(c.balanceCents),
  customer: c,
});

// isLineError(error): el aviso es de una línea o del descuento al total; el cobro se cierra y pasa a fail.
export function openCheckout({ total, send, done, fail, isLineError }) {
  let saved = null;
  let failed = null;
  let customer = null;
  // El monto a crédito con el que se aceptó pasar el límite: si cambia, hay que volver a aceptarlo.
  let acceptedCents = null;
  const credit = createCheckbox({ label: 'Vender a crédito', onChange: () => toggleCredit() });
  const paymentsTitle = h('h3', {}, 'Pagos');
  const paymentsHint = h('p', { class: 'muted small', hidden: true }, 'Dejar el monto vacío si no paga nada ahora.');
  const creditPanel = h('div', { class: 'stack', hidden: true });
  const chosen = h('div', { class: 'stack' });
  const customerError = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const search = createSearchBox({
    placeholder: 'Nombre o identidad del cliente',
    search: async (text) => (await call('customers.search', { search: text })).rows.map(customerOption),
    onPick: (option) => choose(option.customer),
    noMatch: NO_CUSTOMER_MATCH,
    // Enter sin nada escrito confirma, y la ventana avisa que falta elegir el cliente.
    onEmptyEnter: () => modal.root.requestSubmit(),
  });
  const searchField = field({ label: 'Cliente', control: search });
  const limitWarning = h('p', { class: 'form-warning', role: 'status' });
  const acceptLimit = createCheckbox({
    label: 'Vender a crédito aunque pase el límite',
    onChange: (checked) => {
      acceptedCents = checked ? creditCents() : null;
      limitError.replaceChildren();
    },
  });
  const limitError = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const limitBox = h('div', { class: 'stack', hidden: true }, limitWarning, acceptLimit.el, limitError);
  creditPanel.append(searchField.el, chosen, customerError, limitBox);

  // creditCents y overLimit van como funciones declaradas: el editor ya avisa un cambio mientras se crea.
  const editor = createPaymentsEditor({ total, onChange: () => updateLimit() });

  function creditCents() {
    return credit.checked ? Math.max(total - editor.paid(), 0) : 0;
  }

  function overLimit() {
    return Boolean(customer) && credit.checked && customer.balanceCents + creditCents() > customer.creditLimitCents;
  }

  function updateLimit() {
    const over = overLimit();
    limitBox.hidden = !over;
    if (over) {
      limitWarning.textContent = `${overLimitMessage({
        name: customer.name,
        balanceCents: customer.balanceCents,
        creditCents: creditCents(),
        limitCents: customer.creditLimitCents,
      })} Quien vende decide si se fía.`;
    }
    // Lo aceptado vale para ese monto: si lo fiado cambia, la casilla se desmarca y hay que volver a decidir.
    if (!over || (acceptLimit.checked && acceptedCents !== creditCents())) {
      acceptLimit.checked = false;
      acceptedCents = null;
      if (!over) limitError.replaceChildren();
    }
  }

  function choose(next) {
    customer = next;
    customerError.textContent = '';
    searchField.el.hidden = Boolean(customer);
    chosen.replaceChildren(
      ...(customer
        ? [
            h(
              'dl',
              { class: 'facts' },
              h('dt', {}, 'Cliente'),
              h('dd', {}, customer.name, customer.identity ? h('span', { class: 'muted small' }, ` ${customer.identity}`) : null),
              h('dt', {}, 'Saldo ahora'),
              h('dd', { class: 'num' }, balanceText(customer.balanceCents)),
              h('dt', {}, 'Límite de crédito'),
              h('dd', { class: 'num' }, formatMoney(customer.creditLimitCents)),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-small',
                onclick: () => {
                  choose(null);
                  search.focus();
                },
              },
              'Cambiar cliente',
            ),
          ]
        : []),
    );
    updateLimit();
    if (customer) editor.focus();
  }

  function toggleCredit() {
    creditPanel.hidden = !credit.checked;
    paymentsTitle.textContent = credit.checked ? 'Pagado en el momento' : 'Pagos';
    paymentsHint.hidden = !credit.checked;
    editor.setOpen(credit.checked ? CREDIT_MODE : null);
    updateLimit();
    if (credit.checked && !customer) search.focus();
    else editor.focus();
  }

  // Devuelve false si no se pudo leer: queda el saldo que se tenía.
  async function refreshCustomer() {
    try {
      choose(await call('customers.get', { id: customer.id }));
      return true;
    } catch {
      return false;
    }
  }

  const modal = openModal({
    title: 'Cobrar',
    size: 'lg',
    submitLabel: 'Confirmar cobro',
    busyLabel: 'Guardando...',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        { class: 'sale-total checkout-total fit-money-box' },
        h('span', {}, 'Total a cobrar'),
        fitMoney(h('strong', { class: 'num' }, formatMoney(total))),
      ),
      credit.el,
      creditPanel,
      h('div', {}, paymentsTitle, paymentsHint, editor.el),
    ),
    onSubmit: async () => {
      if (credit.checked && !customer) {
        customerError.textContent = PICK_CUSTOMER;
        search.focus();
        return false;
      }
      const values = editor.collect();
      if (!values) return false;
      if (credit.checked && creditCents() === 0) {
        editor.showError({ field: 'payments', message: NOTHING_ON_CREDIT });
        return false;
      }
      if (overLimit() && !acceptLimit.checked) {
        limitError.textContent = ACCEPT_LIMIT;
        acceptLimit.el.focus();
        return false;
      }
      try {
        saved = (
          await send({
            ...values,
            credit: credit.checked ? { customerId: customer.id, overLimitAccepted: acceptLimit.checked } : null,
          })
        ).sale;
      } catch (error) {
        if (error instanceof ApiError && isLineError(error)) {
          failed = error;
          return true;
        }
        if (error instanceof ApiError && credit.checked && error.field === 'customerId') {
          // El saldo cambió en otra sesión o el cliente se desactivó: se vuelve a leer y el aviso queda a la vista.
          const refreshed = await refreshCustomer();
          // Si no se pudo leer el saldo nuevo, la casilla del límite puede no estar a la vista: el aviso va bajo el cliente.
          if (error.code === CREDIT_OVER_LIMIT && refreshed && overLimit()) {
            limitError.textContent = ACCEPT_LIMIT;
            acceptLimit.el.focus();
          } else {
            customerError.textContent = error.message;
          }
          return false;
        }
        if (error instanceof ApiError && editor.showError(error)) return false;
        throw error;
      }
      return true;
    },
    onClose: () => {
      if (saved) setTimeout(() => done(saved));
      else if (failed) setTimeout(() => fail(failed));
    },
  });
  if (!modal) return;
  modal.root.addEventListener('keydown', (event) => {
    if (event.altKey && event.key === '4') {
      event.preventDefault();
      credit.el.click();
      return;
    }
    editor.handleKey(event);
  });
  // Las casillas no se marcan con Enter; en la del límite, Enter confirma como en el resto de la ventana.
  acceptLimit.el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') modal.root.requestSubmit();
  });
  editor.focus();
}
