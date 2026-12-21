// Clientes con crédito: la lista con lo que debe cada uno, la página del cliente con su historial, y los abonos (plan, Fase 6).
import { h } from '../ui/dom.js';
import { dateTimeCell } from '../ui/cells.js';
import { textInput } from '../ui/list-filters.js';
import { createListScreen } from '../ui/list-screen.js';
import { createSelect } from '../ui/select.js';
import { openFormModal } from '../ui/form.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { keepRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatMoney, formatSignedMoney } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { cleanText, moneyTextProblem } from '../shared/items.js';
import { can } from '../shared/permissions.js';
import { DEFAULT_PAGE_SIZE } from '../shared/pagination.js';
import { PAYMENT_METHODS, reasonProblem, REASON_MAX } from '../shared/sales.js';
import {
  balanceText,
  CUSTOMER_NAME_MAX,
  CUSTOMER_NOT_FOUND,
  CUSTOMER_SEARCH,
  customerNameProblem,
  IDENTITY_MAX,
  identityProblem,
  MOVEMENT_LABELS,
  OWING_OPTIONS,
  PHONE_MAX,
  phoneProblem,
  ZERO_LIMIT,
} from '../shared/credit.js';
import { createPaymentsEditor } from './payments.js';
import { ensureCashOpen } from './cash.js';

const LIST_KEY = 'clientes';
// Los espacios de más no cuentan y se quitan al guardar: el campo deja escribir un poco más que el máximo.
const TYPING_MARGIN = 10;
const LIMIT_EMPTY = 'Ingresar el límite de crédito.';
// Con poco ancho la lista esconde el teléfono y el límite, que están en el detalle del cliente.
const HIDE = { phone: 'col-hide-medium', limit: 'col-hide-narrow', registeredBy: 'col-hide-narrow' };
const LIST_HEAD_CLASSES = { Teléfono: HIDE.phone, Límite: `num ${HIDE.limit}`, Debe: 'num' };
const HISTORY_HEAD_CLASSES = { Registró: HIDE.registeredBy, Monto: 'num', Saldo: 'num' };

function customerDefs(customer = null) {
  return [
    {
      name: 'name',
      label: 'Nombre',
      input: textInput({ maxlength: CUSTOMER_NAME_MAX + TYPING_MARGIN, value: customer?.name ?? '' }),
      hint: 'Nombre y apellido, como se busca al vender a crédito.',
      check: customerNameProblem,
    },
    {
      name: 'identity',
      label: 'Número de identidad (opcional)',
      input: textInput({ maxlength: IDENTITY_MAX + TYPING_MARGIN, spellcheck: 'false', value: customer?.identity ?? '' }),
      hint: 'Por ejemplo 0801-1990-12345. No se repite entre clientes.',
      check: identityProblem,
    },
    {
      name: 'phone',
      label: 'Teléfono (opcional)',
      input: textInput({ inputmode: 'tel', maxlength: PHONE_MAX + TYPING_MARGIN, value: customer?.phone ?? '' }),
      check: phoneProblem,
    },
    {
      name: 'creditLimitCents',
      label: 'Límite de crédito (L)',
      input: textInput({ inputmode: 'decimal', maxlength: 18, value: customer ? centsToPlain(customer.creditLimitCents) : '' }),
      hint: 'Lo máximo que puede deber. Al vender, la pantalla avisa si se pasa, y quien vende decide.',
      check: (v) => moneyTextProblem(v, { empty: LIMIT_EMPTY, zero: ZERO_LIMIT }),
    },
  ];
}

function openCustomerForm({ customer = null, done }) {
  openFormModal({
    title: customer ? 'Cambiar datos del cliente' : 'Nuevo cliente',
    size: 'md',
    submitLabel: customer ? 'Guardar' : 'Crear cliente',
    defs: customerDefs(customer),
    send: (v) => {
      const values = {
        name: v.name,
        identity: cleanText(v.identity) || null,
        phone: cleanText(v.phone) || null,
        creditLimitCents: parseMoney(v.creditLimitCents).value,
      };
      if (
        customer &&
        cleanText(v.name) === customer.name &&
        values.identity === customer.identity &&
        values.phone === customer.phone &&
        values.creditLimitCents === customer.creditLimitCents
      ) {
        return null;
      }
      return call(customer ? 'customers.update' : 'customers.create', customer ? { id: customer.id, ...values } : values);
    },
    done,
  });
}

// Abono con pago mixto: lo pagado baja el saldo y no puede pasarlo.
async function openPayment(customer, done) {
  if (!(await ensureCashOpen())) return;
  const id = crypto.randomUUID();
  const editor = createPaymentsEditor({
    total: customer.balanceCents,
    open: {
      rest: (cents) => (cents ? `Queda debiendo ${formatMoney(cents)}.` : 'Con este abono queda sin deuda.'),
      over: (cents) => `El abono pasa el saldo por ${formatMoney(cents)}. Escribir un monto menor.`,
      empty: 'Ingresar el monto del abono.',
    },
    ignoreEmptyRows: true,
  });
  let saved = null;
  const modal = openModal({
    title: `Abono de ${customer.name}`,
    size: 'lg',
    submitLabel: 'Registrar abono',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        { class: 'sale-total checkout-total' },
        h('span', {}, 'Debe'),
        h('strong', { class: 'num' }, formatMoney(customer.balanceCents)),
      ),
      h('h3', {}, 'Pagos'),
      editor.el,
    ),
    onSubmit: async () => {
      const values = editor.collect();
      if (!values) return false;
      try {
        saved = (await call('credit.pay', { id, customerId: customer.id, ...values })).payment;
      } catch (error) {
        if (error instanceof ApiError && editor.showError(error)) return false;
        throw error;
      }
      return true;
    },
    onClose: () => {
      if (saved) setTimeout(() => done(saved));
    },
  });
  if (!modal) return;
  modal.root.addEventListener('keydown', (event) => editor.handleKey(event));
  editor.focus();
}

async function openVoidPayment(row, done) {
  if (!(await ensureCashOpen())) return;
  const id = crypto.randomUUID();
  openFormModal({
    title: `Anular el abono ${row.code}`,
    size: 'sm',
    danger: true,
    submitLabel: 'Anular abono',
    intro: `Abono de ${formatMoney(-row.amountCents)}. El saldo del cliente vuelve a subir en ese monto. El abono y su anulación quedan en el historial y en la auditoría.`,
    defs: [
      {
        name: 'reason',
        label: 'Motivo de la anulación',
        input: textInput({ maxlength: REASON_MAX + 10 }),
        check: (value) => reasonProblem(value, 'anulación'),
      },
    ],
    send: (v) => call('credit.voidPayment', { id, paymentId: row.refId, reason: v.reason }),
    done,
  });
}

export function renderCustomers(main, { user }) {
  const manage = can(user, 'customers.manage');
  const pay = can(user, 'credit.pay');
  const title = h('h1', { tabindex: '-1' }, 'Clientes con crédito');
  const summary = h('p', { class: 'muted', 'aria-live': 'polite' });
  const owing = createSelect({ ariaLabel: 'Saldo', options: OWING_OPTIONS, value: 'all', onChange: () => list.reload({ page: 1 }) });
  const list = createListScreen({
    listKey: LIST_KEY,
    api: 'customers.list',
    loadingText: 'Cargando clientes...',
    search: CUSTOMER_SEARCH,
    filters: [{ key: 'owing', select: owing, initial: 'all' }],
    extraArgs: (state) => ({ owing: state.filters.owing }),
    table,
    empty: emptyContent,
    focusFallback: title,
  });
  owing.setValue(list.savedFilter('owing') ?? 'all');

  function edit(customer, button) {
    openCustomerForm({
      customer,
      done: (saved) => {
        if (!saved) return;
        toast('Cliente guardado.');
        keepRowFocus(button);
        list.reload({}, { showId: saved.id });
      },
    });
  }

  function toggle(customer, button) {
    runRowAction(button, {
      confirm: customer.active
        ? {
            title: 'Desactivar cliente',
            message: `${customer.name} ya no podrá comprar a crédito. Su historial se conserva, puede seguir abonando y se puede volver a activar.`,
            confirmLabel: 'Desactivar',
            danger: true,
          }
        : null,
      action: () => call('customers.setActive', { id: customer.id, active: !customer.active }),
      done: () => {
        toast(customer.active ? 'Cliente desactivado.' : 'Cliente activado.');
        list.reload();
      },
    });
  }

  function receive(customer, button) {
    openPayment(customer, (payment) => {
      toast(`Abono ${payment.code} registrado.`);
      keepRowFocus(button);
      list.reload();
    });
  }

  function newCustomer() {
    openCustomerForm({
      done: (created) => {
        toast('Cliente creado.');
        list.resetFilters();
        list.reload({}, { showId: created.id });
      },
    });
  }

  function table(data) {
    summary.textContent = `Entre todos los clientes deben ${formatMoney(data.owedCents)}.`;
    const actions = manage || pay;
    const headers = ['Cliente', 'Identidad', 'Teléfono', 'Límite', 'Debe', 'Estado', actions ? 'Acciones' : null].filter(Boolean);
    return h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('caption', { class: 'visually-hidden' }, 'Clientes con crédito'),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            headers.map((t) => h('th', { scope: 'col', class: LIST_HEAD_CLASSES[t] ?? null }, t)),
          ),
        ),
        h(
          'tbody',
          {},
          data.rows.map((c) =>
            h(
              'tr',
              {},
              h('td', { class: 'cell-name' }, h('a', { href: `#/clientes/${c.id}` }, c.name)),
              h('td', { class: 'nowrap' }, c.identity ?? ''),
              h('td', { class: `nowrap ${HIDE.phone}` }, c.phone ?? ''),
              h('td', { class: `num nowrap ${HIDE.limit}` }, formatMoney(c.creditLimitCents)),
              h(
                'td',
                { class: 'num nowrap' },
                h('strong', {}, balanceText(c.balanceCents)),
                c.balanceCents > c.creditLimitCents ? h('span', { class: 'cell-note' }, 'Pasa el límite') : null,
              ),
              h('td', {}, c.active ? 'Activo' : 'Desactivado'),
              actions
                ? h(
                    'td',
                    {},
                    rowActions(
                      c.id,
                      [
                        pay && c.balanceCents > 0 ? rowButton('Recibir abono', c.name, (el) => receive(c, el)) : null,
                        manage ? rowButton('Cambiar', c.name, (el) => edit(c, el)) : null,
                        manage && c.active ? rowButton('Desactivar', c.name, (el) => toggle(c, el), { danger: true }) : null,
                        manage && !c.active ? rowButton('Activar', c.name, (el) => toggle(c, el)) : null,
                      ].filter(Boolean),
                      { compact: true },
                    ),
                  )
                : null,
            ),
          ),
        ),
      ),
    );
  }

  function emptyContent({ data, search, filtered, clear }) {
    summary.textContent = data.owedCents ? `Entre todos los clientes deben ${formatMoney(data.owedCents)}.` : '';
    const create = manage ? { label: 'Nuevo cliente', onClick: newCustomer } : null;
    if (!data.anyCustomer) {
      return {
        message: manage
          ? 'Todavía no hay clientes con crédito. Crear el primero con Nuevo cliente.'
          : 'Todavía no hay clientes con crédito.',
        action: create,
      };
    }
    if (search) return { message: 'Ningún cliente coincide con la búsqueda. Probar con otra palabra o mostrar Todos.', action: clear };
    if (filtered) return { message: 'Ningún cliente coincide con los filtros.', action: clear };
    return { message: 'No hay clientes activos. Para ver los desactivados, elegir Desactivados en Mostrar.', action: create };
  }

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, title, summary),
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newCustomer }, 'Nuevo cliente') : null,
    ),
    list.filtersEl,
    list.results,
  );
  list.reload();
}

const movementLink = (row) =>
  ['credit_sale', 'sale_void', 'sale_return'].includes(row.kind) ? h('a', { href: `#/ventas/${row.refId}` }, row.code) : row.code;

function movementDetail(row) {
  if (row.kind === 'payment') {
    const methods = row.payments.map((p) => `${PAYMENT_METHODS[p.method]} ${formatMoney(p.amountCents)}`).join(', ');
    return row.voided ? `${methods}. Anulado.` : methods;
  }
  return row.note ? `Motivo: ${row.note}` : '';
}

export function renderCustomer(main, { user, id }) {
  const holder = h('div', { class: 'wide-panels stack' }, loadingState('Cargando el cliente...'));
  let page = 1;
  let pageSize = DEFAULT_PAGE_SIZE;
  // Solo se dibuja la última consulta: una respuesta vieja, de una página anterior, no la tapa.
  let token = 0;
  main.replaceChildren(h('p', {}, h('a', { href: '#/clientes', class: 'back-link' }, 'Volver a Clientes')), holder);

  async function load({ focusTitle = true } = {}) {
    const mine = (token += 1);
    try {
      const data = await call('customers.history', { customerId: id, page, pageSize });
      if (mine !== token) return;
      draw(data, focusTitle);
    } catch (error) {
      if (mine !== token) return;
      if (error instanceof ApiError && error.code === CUSTOMER_NOT_FOUND) {
        holder.replaceChildren(
          emptyState({ message: error.message, action: h('a', { href: '#/clientes', class: 'btn' }, 'Ver clientes') }),
        );
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      holder.replaceChildren(errorState({ retry: () => load() }));
    }
  }

  function draw(data, focusTitle) {
    const { customer } = data;
    const title = h('h1', { tabindex: '-1' }, customer.name);
    const available = customer.creditLimitCents - customer.balanceCents;
    const actions = h(
      'div',
      { class: 'actions-row' },
      can(user, 'credit.pay') && customer.balanceCents > 0
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () =>
                openPayment(customer, (payment) => {
                  toast(`Abono ${payment.code} registrado.`);
                  page = 1;
                  load();
                }),
            },
            'Recibir abono',
          )
        : null,
      can(user, 'customers.manage')
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn',
              onclick: () =>
                openCustomerForm({
                  customer,
                  done: (saved) => {
                    if (!saved) return;
                    toast('Cliente guardado.');
                    load();
                  },
                }),
            },
            'Cambiar datos',
          )
        : null,
    );
    const voidable = can(user, 'credit.pay');
    const rows = data.rows.map((r) =>
      h(
        'tr',
        {},
        dateTimeCell(r.createdAt),
        // El número va debajo del movimiento: una columna menos deja el monto y el saldo a la vista con poco ancho.
        h('td', {}, MOVEMENT_LABELS[r.kind], h('span', { class: 'cell-note nowrap' }, movementLink(r))),
        // Con poco ancho, quién registró pasa de su columna a una línea debajo del detalle.
        h('td', { class: 'cell-wrap' }, movementDetail(r), h('span', { class: 'cell-note only-narrow' }, `Registró ${r.userName}`)),
        h('td', { class: HIDE.registeredBy }, r.userName),
        h('td', { class: 'num nowrap' }, formatSignedMoney(r.amountCents)),
        h('td', { class: 'num nowrap' }, balanceText(r.balanceAfterCents)),
        voidable
          ? h(
              'td',
              {},
              r.kind === 'payment' && !r.voided
                ? rowActions(
                    r.refId,
                    [
                      rowButton(
                        'Anular abono',
                        r.code,
                        () =>
                          openVoidPayment(r, () => {
                            toast(`Abono ${r.code} anulado.`);
                            load();
                          }),
                        { danger: true },
                      ),
                    ],
                    { compact: true },
                  )
                : '',
            )
          : null,
      ),
    );
    const headers = ['Fecha y hora', 'Movimiento', 'Detalle', 'Registró', 'Monto', 'Saldo', voidable ? 'Acciones' : null].filter(Boolean);
    holder.replaceChildren(
      h(
        'div',
        { class: 'page-head' },
        h(
          'div',
          {},
          title,
          h('p', { class: 'muted' }, [customer.identity, customer.phone].filter(Boolean).join(' · ') || 'Sin identidad ni teléfono'),
        ),
        h('span', { class: `chip ${customer.active ? 'chip-ok' : 'chip-yellow'}` }, customer.active ? 'Activo' : 'Desactivado'),
      ),
      actions,
      h(
        'section',
        { class: 'panel', 'aria-labelledby': 'customer-balance-title' },
        h('h2', { id: 'customer-balance-title' }, 'Saldo'),
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, customer.balanceCents < 0 ? 'A favor' : 'Debe'),
          h('dd', { class: 'num' }, h('strong', {}, formatMoney(Math.abs(customer.balanceCents)))),
          h('dt', {}, 'Límite de crédito'),
          h('dd', { class: 'num' }, formatMoney(customer.creditLimitCents)),
          h('dt', {}, available >= 0 ? 'Disponible' : 'Pasa el límite por'),
          h('dd', { class: 'num' }, formatMoney(Math.abs(available))),
        ),
        customer.active ? null : h('p', { class: 'muted small' }, 'Desactivado: ya no compra a crédito, pero puede abonar lo que debe.'),
      ),
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'customer-history-title' },
        h('h2', { id: 'customer-history-title' }, 'Compras a crédito y abonos'),
        data.total === 0
          ? emptyState({
              message: 'Todavía no tiene compras a crédito. Para venderle a crédito, marcar Vender a crédito en la ventana Cobrar.',
            })
          : h(
              'div',
              { class: 'stack' },
              h(
                'div',
                { class: 'table-wrap' },
                h(
                  'table',
                  {},
                  h('caption', { class: 'visually-hidden' }, `Historial de ${customer.name}`),
                  h(
                    'thead',
                    {},
                    h(
                      'tr',
                      {},
                      headers.map((t) => h('th', { scope: 'col', class: HISTORY_HEAD_CLASSES[t] ?? null }, t)),
                    ),
                  ),
                  h('tbody', {}, rows),
                ),
              ),
              pagination({
                total: data.total,
                page: data.page,
                pageSize: data.pageSize,
                onChange: (next) => {
                  page = next.page ?? page;
                  pageSize = next.pageSize ?? pageSize;
                  load({ focusTitle: false });
                },
              }),
            ),
      ),
    );
    if (focusTitle) title.focus({ preventScroll: true });
  }

  load();
}
