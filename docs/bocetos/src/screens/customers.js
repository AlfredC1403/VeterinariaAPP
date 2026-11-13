// Clientes con crédito: lista con saldo, ficha con compras y abonos, abono con pago mixto.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { field, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { centsToPlain, parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { normalizeText } from '../../../../inventario-temporal/public/js/shared/text.js';
import { creditPayments, customers, sales, settings } from '../data.js';
import { customerBalance, customerById, listState, saleCredit, saleTotal, store } from '../store.js';
import { CASH_CLOSED, openCash, registerCreditPayment } from '../actions.js';
import { createPaymentsEditor } from '../payments.js';
import { emptyState, focusSubmit, money, pageHead, pagedTable, summaryRow } from '../ui.js';

function customerModal(customer, onDone) {
  const name = textInput({ value: customer?.name ?? '', maxlength: 80 });
  const identity = textInput({ value: customer?.identity ?? '', maxlength: 20, placeholder: '0801-1990-12345' });
  const limit = textInput({ value: customer ? centsToPlain(customer.limit) : '', inputmode: 'decimal' });
  const f = {
    name: field({ label: 'Nombre', control: name }),
    identity: field({ label: 'Número de identidad (opcional)', control: identity }),
    limit: field({ label: 'Límite de crédito', control: limit, hint: 'Al pasarlo, la venta muestra un aviso y quien vende decide.' }),
  };
  openModal({
    title: customer ? `Editar ${customer.name}` : 'Cliente nuevo',
    size: 'md',
    body: h('div', { class: 'stack' }, f.name.el, f.identity.el, f.limit.el),
    submitLabel: customer ? 'Guardar cambios' : 'Crear cliente',
    onSubmit: () => {
      let ok = true;
      Object.values(f).forEach((x) => x.setError(''));
      if (!name.value.trim()) {
        f.name.setError('Ingresar el nombre del cliente.');
        ok = false;
      }
      const id = identity.value.trim();
      if (id && customers.some((c) => c !== customer && c.identity === id)) {
        f.identity.setError('Ya hay un cliente con ese número de identidad.');
        ok = false;
      }
      const l = parseMoney(limit.value);
      if (!l.ok) {
        f.limit.setError(l.error === 'Ingresar el monto.' ? 'Ingresar el límite de crédito.' : l.error);
        ok = false;
      }
      if (!ok) return false;
      if (customer) Object.assign(customer, { name: name.value.trim(), identity: id, limit: l.value });
      else customers.push({ id: `c${customers.length + 1}`, name: name.value.trim(), identity: id, limit: l.value });
      toast(customer ? 'Cliente guardado' : 'Cliente creado');
      setTimeout(onDone);
    },
  });
}

export function renderCustomers(container, { refresh }) {
  const state = listState('clientes');
  const search = textInput({ value: state.search ?? '', placeholder: 'Nombre o número de identidad' });
  const holder = h('div', {});

  function paint() {
    const text = normalizeText(state.search ?? '');
    const rows = customers.filter((c) => !text || normalizeText(`${c.name} ${c.identity}`).includes(text));
    holder.replaceChildren(
      pagedTable({
        state,
        caption: 'Clientes con crédito',
        rows,
        empty: emptyState(
          customers.length ? 'Ningún cliente coincide con la búsqueda.' : 'Todavía no hay clientes con crédito.',
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => customerModal(null, refresh) }, 'Cliente nuevo'),
        ),
        onRowClick: (c) => (location.hash = `#/cliente/${c.id}`),
        columns: [
          { label: 'Cliente', render: (c) => h('a', { href: `#/cliente/${c.id}`, class: 'cell-title' }, c.name) },
          { label: 'Identidad', render: (c) => c.identity || 'Sin número' },
          { label: 'Límite', num: true, render: (c) => money(c.limit) },
          {
            label: 'Saldo',
            num: true,
            render: (c) => {
              const b = customerBalance(c.id);
              return h('span', {}, money(b), b > c.limit ? [' ', h('span', { class: 'chip chip-red' }, 'Pasa el límite')] : null);
            },
          },
        ],
      }),
    );
  }

  search.addEventListener('input', () => {
    state.search = search.value;
    state.page = 1;
    paint();
  });
  container.replaceChildren(
    pageHead(
      'Clientes con crédito',
      'Saldo de cada cliente: ventas a crédito menos abonos y devoluciones.',
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => customerModal(null, refresh) }, 'Cliente nuevo'),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'toolbar' }, field({ label: 'Buscar', control: search, className: 'field-search' }).el),
      holder,
    ),
  );
  paint();
}

function paymentModal(customer, refresh) {
  const balance = customerBalance(customer.id);
  const payments = createPaymentsEditor({ initialAmount: 0 });
  const go = () =>
    openModal({
      title: `Abono de ${customer.name}`,
      size: 'md',
      body: h('div', { class: 'stack' }, summaryRow('Saldo actual', money(balance), { strong: true }), payments.el),
      submitLabel: 'Registrar abono',
      onSubmit: (modal) => {
        const list = payments.collect();
        if (!list) return false;
        const amount = list.reduce((sum, p) => sum + p.amount, 0);
        if (amount === 0) {
          payments.setAmountError('Ingresar el monto del abono.');
          return false;
        }
        if (amount > balance) {
          modal.setFormError(`El abono pasa el saldo por ${money(amount - balance)}. El abono tiene que ser de ${money(balance)} o menos.`);
          return false;
        }
        registerCreditPayment(customer.id, list);
        toast(`Abono de ${money(amount)} registrado. Saldo: ${money(balance - amount)}.`);
        setTimeout(refresh);
      },
    }) && payments.focus();
  if (store.cash.closed) {
    toast(CASH_CLOSED, { type: 'error' });
  } else if (!store.cash.open) {
    const modal = openModal({
      title: 'Abrir caja',
      size: 'sm',
      body: h(
        'div',
        { class: 'stack' },
        h('p', {}, 'El abono suma a la caja del día. Para recibirlo hay que abrir la caja con el fondo fijo.'),
        summaryRow('Fondo fijo', money(settings.cashFund), { strong: true }),
      ),
      submitLabel: 'Abrir caja',
      onSubmit: () => {
        openCash();
        toast('Caja abierta');
        setTimeout(go);
      },
    });
    focusSubmit(modal);
  } else go();
}

export function renderCustomer(container, { params, refresh }) {
  const customer = customerById(params[0]);
  if (!customer) {
    container.replaceChildren(
      pageHead('Cliente no encontrado'),
      h(
        'section',
        { class: 'panel' },
        emptyState('Este cliente no existe.', h('a', { href: '#/clientes', class: 'btn' }, 'Volver a clientes')),
      ),
    );
    return;
  }
  const balance = customerBalance(customer.id);
  const creditSales = sales.filter((s) => s.customerId === customer.id).sort((a, b) => b.at.localeCompare(a.at));
  const customerPayments = creditPayments.filter((p) => p.customerId === customer.id).sort((a, b) => b.at.localeCompare(a.at));
  container.replaceChildren(
    h('p', {}, h('a', { href: '#/clientes' }, 'Volver a clientes')),
    pageHead(
      customer.name,
      customer.identity ? `Identidad ${customer.identity}` : 'Sin número de identidad',
      h('button', { type: 'button', class: 'btn', onclick: () => customerModal(customer, refresh) }, 'Editar datos y límite'),
      h(
        'button',
        { type: 'button', class: 'btn btn-primary', disabled: balance <= 0, onclick: () => paymentModal(customer, refresh) },
        'Recibir abono',
      ),
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'dl',
        { class: 'summary' },
        h('div', {}, h('dt', {}, 'Saldo'), h('dd', {}, money(balance))),
        h('div', {}, h('dt', {}, 'Límite'), h('dd', {}, money(customer.limit))),
        h('div', {}, h('dt', {}, 'Disponible'), h('dd', {}, money(Math.max(0, customer.limit - balance)))),
      ),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Compras a crédito')),
      pagedTable({
        state: listState(`cliente-${customer.id}-ventas`),
        caption: 'Compras a crédito',
        rows: creditSales,
        empty: emptyState('Este cliente todavía no tiene compras a crédito. Se agregan al cobrar una venta con la opción A crédito.'),
        columns: [
          { label: 'Venta', render: (s) => s.number },
          { label: 'Fecha', render: (s) => s.at },
          { label: 'Total', num: true, render: (s) => money(saleTotal(s)) },
          { label: 'Pagado al comprar', num: true, render: (s) => money(saleTotal(s) - s.credit) },
          {
            label: 'A crédito',
            num: true,
            // Lo que queda a crédito después de las devoluciones, que es lo que suma al saldo.
            render: (s) => (s.status === 'anulada' ? h('span', { class: 'chip chip-expired' }, 'Anulada') : money(saleCredit(s))),
          },
        ],
      }),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Abonos')),
      pagedTable({
        state: listState(`cliente-${customer.id}-abonos`),
        caption: 'Abonos',
        rows: customerPayments,
        empty: emptyState('Sin abonos todavía.'),
        columns: [
          { label: 'Fecha', render: (p) => p.at },
          { label: 'Cómo pagó', render: (p) => p.payments.map((x) => `${x.method} ${money(x.amount)}`).join(', ') },
          { label: 'Monto', num: true, render: (p) => money(p.amount) },
        ],
      }),
    ),
  );
}
