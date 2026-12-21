// Ventas registradas: la lista del día con búsqueda por número y fecha (RD-18, RD-19), el detalle de cada venta, su
// anulación y sus devoluciones parciales.
import { h } from '../ui/dom.js';
import { dateTimeCell } from '../ui/cells.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createDatePicker } from '../ui/datepicker.js';
import { pagination } from '../ui/pagination.js';
import { openFormModal } from '../ui/form.js';
import { openModal } from '../ui/modal.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { ensureCashOpen } from './cash.js';
import { printTicket, REPEAT_PRINT_MS } from './ticket.js';
import {
  formatCount,
  formatDateTime,
  formatMoney,
  formatQuantity,
  formatQuantityWithUnit,
  formatSignedMoney,
  todayLocal,
} from '../shared/format.js';
import { listMemory } from '../shared/pagination.js';
import { can } from '../shared/permissions.js';
import {
  formatRate,
  lineRefund,
  parseReturnQuantity,
  PAYMENT_METHODS,
  reasonProblem,
  REASON_MAX,
  SALE_CHANGED,
  SALE_STATUS_LABELS,
  shownSaleStatus,
} from '../shared/sales.js';

const LIST_KEY = 'ventas';
const SEARCH_DELAY_MS = 250;
const FIX_DATE = 'Corregir la fecha para ver las ventas.';
const STATUS_CHIPS = { active: 'chip-ok', credit: 'chip-yellow', returned: 'chip-yellow', voided: 'chip-red' };

export function saleStatusChip(status, creditCents = 0) {
  const shown = shownSaleStatus(status, creditCents);
  return h('span', { class: `chip ${STATUS_CHIPS[shown]}` }, SALE_STATUS_LABELS[shown]);
}

export function renderSales(main, { user }) {
  let state = listMemory.restore(LIST_KEY);
  // Sin nada guardado, la lista abre en las ventas de hoy; una fecha borrada a propósito muestra todas.
  const date = state.filters.date ?? todayLocal();
  const search = textInput({ type: 'search', placeholder: 'Número, por ejemplo P-000012 o 12', maxlength: 20, value: state.search });
  const searchField = field({ label: 'Buscar por número', control: search });
  const picker = createDatePicker({ value: date, label: 'Fecha', onChange: () => reload({ page: 1 }) });
  const dateField = field({ label: 'Fecha', control: picker });
  const title = h('h1', { tabindex: '-1' }, 'Ventas registradas');
  const summary = h('p', { class: 'muted', 'aria-live': 'polite' });
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' }, loadingState('Cargando las ventas...'));
  let token = 0;
  let timer = null;

  async function reload(patch = {}) {
    clearTimeout(timer);
    const problem = picker.error();
    dateField.setError(problem);
    if (problem) {
      token += 1;
      summary.textContent = '';
      results.replaceChildren(emptyState({ message: FIX_DATE }));
      return;
    }
    state = { ...state, ...patch, search: search.value.trim(), filters: { date: picker.value } };
    listMemory.save(LIST_KEY, state);
    const mine = (token += 1);
    try {
      const data = await call('sales.list', {
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        date: state.filters.date || null,
      });
      if (mine !== token) return;
      if (data.page !== state.page) {
        state = { ...state, page: data.page };
        listMemory.save(LIST_KEY, state);
      }
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (error instanceof ApiError && error.field === 'date') {
        dateField.setError(error.message);
        summary.textContent = '';
        results.replaceChildren(emptyState({ message: FIX_DATE }));
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      summary.textContent = '';
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  function clearFilters() {
    search.value = '';
    picker.value = todayLocal();
    search.focus();
    reload({ page: 1 });
  }

  function draw(data) {
    const { activeCount, soldCents } = data.totals;
    const when = state.filters.date ? `el ${state.filters.date}` : 'en todas las fechas';
    const matching = state.search ? ` que ${activeCount === 1 ? 'coincide' : 'coinciden'} con la búsqueda` : '';
    summary.textContent = `${activeCount === 1 ? '1 venta' : `${formatCount(activeCount)} ventas`} ${when}${matching}, sin contar las anuladas. Vendido: ${formatMoney(soldCents)}, ya restadas las devoluciones.`;
    if (data.total === 0) {
      const today = state.filters.date === todayLocal() && !state.search;
      results.replaceChildren(
        emptyState(
          today
            ? {
                message: 'Todavía no hay ventas hoy. Las ventas cobradas en Vender aparecen aquí.',
                action: can(user, 'sales.create') ? h('a', { href: '#/vender', class: 'btn btn-primary' }, 'Ir a Vender') : null,
              }
            : {
                message: 'Ninguna venta coincide con la fecha o el número. Cambiar la fecha o quitar los filtros.',
                action: { label: 'Quitar filtros', onClick: clearFilters },
              },
        ),
      );
      return;
    }
    const rows = data.rows.map((s) =>
      h(
        'tr',
        {},
        h('td', { class: 'nowrap' }, h('a', { href: `#/ventas/${s.id}` }, s.code)),
        dateTimeCell(s.createdAt),
        h('td', {}, s.userName),
        h('td', {}, saleStatusChip(s.status, s.creditCents)),
        // Lo devuelto va debajo del total, no en su propia columna: así el total cabe a 1024 px sin desplazar.
        h(
          'td',
          { class: 'num nowrap' },
          h('span', { class: s.status === 'voided' ? 'sale-total-voided' : null }, formatMoney(s.totalCents)),
          s.refundedCents
            ? h('span', { class: 'cell-note' }, 'Devuelto ', h('span', { class: 'nowrap' }, formatSignedMoney(-s.refundedCents)))
            : null,
          s.creditCents ? h('span', { class: 'cell-note' }, `A crédito: ${s.customerName}`) : null,
        ),
      ),
    );
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Ventas registradas'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Número', 'Fecha y hora', 'Atendió', 'Estado', 'Total'].map((t) =>
                h('th', { scope: 'col', class: t === 'Total' ? 'num' : null }, t),
              ),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => reload({ page: 1 }), SEARCH_DELAY_MS);
  });

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, title, summary),
      can(user, 'sales.create') ? h('a', { href: '#/vender', class: 'btn btn-primary' }, 'Vender') : null,
    ),
    h('div', { class: 'filters filters-labeled' }, searchField.el, dateField.el),
    results,
  );
  reload();
}

// "-L 30.00 (10 %)" o "-L 30.00".
const discountText = (cents, rate) => (cents ? `${formatSignedMoney(-cents)}${rate ? ` (${formatRate(rate)})` : ''}` : '');

function factRows(pairs) {
  return h(
    'dl',
    { class: 'facts' },
    pairs.filter(Boolean).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
  );
}

export function renderSaleDetail(main, { user, id }) {
  const holder = h('div', { class: 'wide-panels stack' }, loadingState('Cargando la venta...'));
  main.replaceChildren(h('p', {}, h('a', { href: '#/ventas', class: 'back-link' }, 'Volver a Ventas registradas')), holder);

  async function load() {
    try {
      draw(await call('sales.get', { id }));
    } catch (error) {
      // La capa de datos dice qué pasó, por ejemplo que la venta no está en esta computadora.
      if (error instanceof ApiError && error.code !== 'session_closed') {
        holder.replaceChildren(
          emptyState({ message: error.message, action: h('a', { href: '#/ventas', class: 'btn' }, 'Ver ventas registradas') }),
        );
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      holder.replaceChildren(errorState({ retry: load }));
    }
  }

  // draw pone el foco en el título. Con stale, la venta cambió en otra sesión y no se guardó nada.
  function afterChange(message, { stale = false } = {}) {
    toast(message, stale ? { type: 'error' } : {});
    load();
  }

  // Reimprime el ticket tal como se cobró, con la fecha de la reimpresión (plan, Fase 8).
  let printedAt = 0;
  async function reprint(button) {
    if (button.getAttribute('aria-disabled') === 'true' || Date.now() - printedAt < REPEAT_PRINT_MS) return;
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Imprimiendo...';
    const { problem } = await printTicket({ saleId: id, reprint: true });
    button.removeAttribute('aria-disabled');
    button.textContent = 'Reimprimir ticket';
    if (problem) toast(problem, { type: 'error' });
    else {
      printedAt = Date.now();
      toast('Ticket enviado a la impresora.');
    }
  }

  function draw(sale) {
    const title = h('h1', { tabindex: '-1' }, `Venta ${sale.code}`);
    const actions = h(
      'div',
      { class: 'actions-row' },
      can(user, 'tickets.print')
        ? h('button', { type: 'button', class: 'btn', onclick: (event) => reprint(event.currentTarget) }, 'Reimprimir ticket')
        : null,
      sale.returnable && can(user, 'sales.return')
        ? h('button', { type: 'button', class: 'btn', onclick: () => openReturn(sale, afterChange) }, 'Registrar devolución')
        : null,
      sale.voidable && can(user, 'sales.void')
        ? h('button', { type: 'button', class: 'btn btn-danger', onclick: () => openVoid(sale, afterChange) }, 'Anular venta')
        : null,
    );
    const lines = sale.lines.map((l) =>
      h(
        'tr',
        {},
        h(
          'td',
          {},
          h('span', { class: 'cell-name' }, l.name),
          l.kind === 'service' ? h('span', { class: 'muted small' }, ' Servicio') : null,
        ),
        // Las notas (devuelto, sugerido, porcentaje) van en una segunda línea para que el importe quepa a 1024 px.
        h(
          'td',
          { class: 'num cell-wrap' },
          l.kind === 'service' ? formatQuantity(l.qtyMilli) : formatQuantityWithUnit(l.qtyMilli, l.unitName),
          l.returnedQtyMilli
            ? h('span', { class: 'cell-note' }, `Devuelto ${formatQuantityWithUnit(l.returnedQtyMilli, l.unitName)}`)
            : null,
        ),
        h(
          'td',
          { class: 'num nowrap' },
          formatMoney(l.priceCents),
          l.suggestedPriceCents !== null && l.suggestedPriceCents !== l.priceCents
            ? h('span', { class: 'cell-note' }, `Sugerido ${formatMoney(l.suggestedPriceCents)}`)
            : null,
        ),
        h(
          'td',
          { class: 'num nowrap' },
          l.discountCents ? formatSignedMoney(-l.discountCents) : '',
          l.discountRate ? h('span', { class: 'cell-note' }, formatRate(l.discountRate)) : null,
        ),
        h('td', { class: 'num nowrap' }, h('strong', {}, formatMoney(l.grossCents - l.discountCents))),
      ),
    );
    // Las secciones que no aplican a esta venta llegan como null.
    const sections = [
      h(
        'div',
        { class: 'page-head' },
        h('div', {}, title, h('p', { class: 'muted' }, `${formatDateTime(sale.createdAt)} · Atendió ${sale.userName}`)),
        saleStatusChip(sale.status, sale.credit?.creditCents ?? 0),
      ),
      actions,
      sale.void
        ? h(
            'section',
            { class: 'panel', 'aria-labelledby': 'sale-void-title' },
            h('h2', { id: 'sale-void-title' }, 'Venta anulada'),
            factRows([
              ['Motivo', sale.void.reason],
              ['Anuló', sale.void.userName],
              ['Fecha y hora', formatDateTime(sale.void.createdAt)],
            ]),
            h('p', { class: 'muted small' }, 'Lo vendido volvió a los lotes de los que salió. La venta no cuenta en lo vendido del día.'),
          )
        : null,
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'sale-lines-title' },
        h('h2', { id: 'sale-lines-title' }, 'Productos y servicios'),
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h('caption', { class: 'visually-hidden' }, `Líneas de la venta ${sale.code}`),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Producto o servicio', 'Cantidad', 'Precio', 'Descuento', 'Importe'].map((t) =>
                  h('th', { scope: 'col', class: t === 'Producto o servicio' ? null : 'num' }, t),
                ),
              ),
            ),
            h('tbody', {}, lines),
          ),
        ),
      ),
      h(
        'div',
        { class: 'detail-grid' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'sale-totals-title' },
          h('h2', { id: 'sale-totals-title' }, 'Total'),
          factRows([
            ['Subtotal', formatMoney(sale.subtotalCents)],
            sale.linesDiscountCents ? ['Descuentos de las líneas', formatSignedMoney(-sale.linesDiscountCents)] : null,
            sale.totalDiscountCents ? ['Descuento al total', discountText(sale.totalDiscountCents, sale.totalDiscountRate)] : null,
            ['Total', h('strong', {}, formatMoney(sale.totalCents))],
            sale.refundedCents ? ['Devuelto', formatSignedMoney(-sale.refundedCents)] : null,
          ]),
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'sale-payments-title' },
          h('h2', { id: 'sale-payments-title' }, 'Pago'),
          sale.payments.length || sale.credit
            ? factRows([
                ...sale.payments.map((p) => [PAYMENT_METHODS[p.method], formatMoney(p.amountCents)]),
                sale.cashReceivedCents !== null ? ['Efectivo recibido', formatMoney(sale.cashReceivedCents)] : null,
                sale.cashReceivedCents !== null ? ['Cambio', formatMoney(sale.changeCents)] : null,
                sale.credit ? ['A crédito', formatMoney(sale.credit.creditCents)] : null,
                sale.credit ? ['Cliente', h('a', { href: `#/clientes/${sale.credit.customerId}` }, sale.credit.customerName)] : null,
                sale.credit?.overLimit ? ['Límite de crédito', 'Se pasó al vender'] : null,
              ])
            : h('p', { class: 'muted' }, `Venta de ${formatMoney(0)}, sin pago.`),
        ),
      ),
      sale.returns.length
        ? h(
            'section',
            { class: 'panel stack', 'aria-labelledby': 'sale-returns-title' },
            h('h2', { id: 'sale-returns-title' }, 'Devoluciones'),
            h(
              'ul',
              { class: 'plain-list stack' },
              sale.returns.map((r) =>
                h(
                  'li',
                  {},
                  h('p', {}, h('strong', {}, `${formatDateTime(r.createdAt)} · ${r.userName} · ${formatSignedMoney(-r.refundCents)}`)),
                  r.creditCents ? h('p', {}, `Bajó el saldo de ${sale.credit.customerName} en ${formatMoney(r.creditCents)}.`) : null,
                  h('p', {}, `Motivo: ${r.reason}`),
                  h('p', { class: 'muted' }, r.lines.map((l) => `${l.name}: ${formatQuantityWithUnit(l.qtyMilli, l.unitName)}`).join(', ')),
                ),
              ),
            ),
          )
        : null,
    ];
    holder.replaceChildren(...sections.filter(Boolean));
    title.focus({ preventScroll: true });
  }

  load();
}

const staleMessage = (sale) => `No se guardó nada: la venta ${sale.code} cambió en otra sesión. Se muestra su estado actual.`;
const isStale = (error) => error instanceof ApiError && error.code === SALE_CHANGED;

async function openVoid(sale, done) {
  if (!(await ensureCashOpen())) return;
  const id = crypto.randomUUID();
  openFormModal({
    title: `Anular la venta ${sale.code}`,
    size: 'sm',
    danger: true,
    submitLabel: 'Anular venta',
    intro: `Total ${formatMoney(sale.totalCents)}. Los productos vuelven a los lotes de los que salieron, y la venta deja de contar en lo vendido.${
      sale.credit ? ` El saldo de ${sale.credit.customerName} baja ${formatMoney(sale.credit.creditCents)}.` : ''
    } La venta y su anulación quedan en el historial y en la auditoría.`,
    defs: [
      {
        name: 'reason',
        label: 'Motivo de la anulación',
        input: textInput({ maxlength: REASON_MAX + 10 }),
        check: (value) => reasonProblem(value, 'anulación'),
      },
    ],
    send: (v) =>
      call('sales.void', { id, saleId: sale.id, reason: v.reason }).then(
        () => false,
        (error) => {
          if (isStale(error)) return true;
          throw error;
        },
      ),
    done: (stale) => (stale ? done(staleMessage(sale), { stale }) : done(`Venta ${sale.code} anulada.`)),
  });
}

// Devolución parcial: una cantidad por producto, en la unidad en que se vendió, y el motivo.
async function openReturn(sale, done) {
  if (!(await ensureCashOpen())) return;
  const id = crypto.randomUUID();
  const rows = sale.lines
    .filter((l) => l.returnableQtyMilli > 0)
    .map((line) => {
      const input = textInput({ inputmode: 'decimal', maxlength: 18, 'aria-label': `Cantidad a devolver de ${line.name}` });
      const error = h('p', { class: 'field-error', 'aria-live': 'polite' });
      const refund = h('span', { class: 'num' });
      return { line, input, error, refund };
    });
  const reason = textInput({ maxlength: REASON_MAX + 10 });
  const reasonField = field({ label: 'Motivo de la devolución', control: reason });
  const totalAmount = h('strong', { class: 'num' }, formatMoney(0));
  const total = h('p', { class: 'sale-total checkout-total' }, h('span', {}, 'Se devuelve'), totalAmount);
  // En una venta a crédito, lo devuelto baja primero lo que queda debiendo de ella; el resto se entrega en efectivo.
  // Lo que el cliente ya abonó de esta venta vuelve en efectivo, igual que en la capa de datos.
  const openCredit = sale.credit
    ? Math.max(Math.min(sale.credit.creditCents - sale.credit.returnedCreditCents, sale.credit.balanceCents), 0)
    : 0;
  const split = h('p', { 'aria-live': 'polite' });

  // El aviso de cada cantidad sale al escribir (RD-22); el de "al menos un producto" se quita al escribir cualquiera.
  for (const row of rows) row.input.addEventListener('input', update);
  reason.addEventListener('input', () => reasonField.setError(''));

  const parsed = (row) => parseReturnQuantity(row.input.value, row.line);

  function update() {
    let sum = 0;
    for (const row of rows) {
      const p = parsed(row);
      setError(row, p.error ?? '');
      const cents = p.qty ? lineRefund(row.line, p.qty) : 0;
      row.refund.textContent = cents ? formatMoney(cents) : '';
      sum += cents;
    }
    totalAmount.textContent = formatMoney(sum);
    const fromCredit = Math.min(sum, openCredit);
    split.textContent =
      sale.credit && sum > 0
        ? `${formatMoney(fromCredit)} bajan el saldo de ${sale.credit.customerName} y ${formatMoney(sum - fromCredit)} se entregan en efectivo.`
        : '';
  }

  const setError = (row, message) => {
    row.error.textContent = message;
    if (message) row.input.setAttribute('aria-invalid', 'true');
    else row.input.removeAttribute('aria-invalid');
  };

  let saved = false;
  let stale = false;
  openModal({
    title: `Devolución de la venta ${sale.code}`,
    size: 'lg',
    submitLabel: 'Registrar devolución',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        'Escribir cuánto devuelve el cliente de cada producto. Lo devuelto vuelve a los lotes de los que salió y el monto se resta de lo vendido hoy.',
      ),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Productos que se pueden devolver'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Producto', 'Vendido', 'Se puede devolver', 'Cantidad a devolver', 'Monto'].map((t) =>
                h('th', { scope: 'col', class: ['Vendido', 'Se puede devolver', 'Monto'].includes(t) ? 'num' : null }, t),
              ),
            ),
          ),
          h(
            'tbody',
            {},
            rows.map((row) =>
              h(
                'tr',
                {},
                h('td', {}, row.line.name),
                h('td', { class: 'num cell-wrap' }, formatQuantityWithUnit(row.line.qtyMilli, row.line.unitName)),
                h('td', { class: 'num cell-wrap' }, formatQuantityWithUnit(row.line.returnableQtyMilli, row.line.unitName)),
                h('td', {}, h('div', { class: 'sale-cell sale-qty' }, row.input, row.error)),
                h('td', { class: 'num nowrap' }, row.refund),
              ),
            ),
          ),
        ),
      ),
      reasonField.el,
      total,
      split,
    ),
    onSubmit: async () => {
      let first = null;
      const lines = [];
      const sent = [];
      for (const row of rows) {
        const p = parsed(row);
        setError(row, p.error ?? '');
        if (p.error && !first) first = row.input;
        if (p.qty) {
          lines.push({ saleLineId: row.line.id, quantityMilli: p.qty });
          sent.push(row);
        }
      }
      if (!first && !lines.length) {
        setError(rows[0], 'Escribir la cantidad de al menos un producto.');
        first = rows[0].input;
      }
      const problem = reasonProblem(reason.value, 'devolución');
      reasonField.setError(problem);
      if (problem && !first) first = reason;
      if (first) {
        first.focus();
        return false;
      }
      try {
        await call('sales.return', { id, saleId: sale.id, lines, reason: reason.value });
      } catch (error) {
        if (isStale(error)) {
          stale = true;
          return true;
        }
        const match = error instanceof ApiError && /^lines\.(\d+)\.quantityMilli$/.exec(error.field ?? '');
        if (match && sent[Number(match[1])]) {
          setError(sent[Number(match[1])], error.message);
          sent[Number(match[1])].input.focus();
          return false;
        }
        if (error instanceof ApiError && error.field === 'reason') {
          reasonField.setError(error.message);
          reason.focus();
          return false;
        }
        throw error;
      }
      saved = true;
      return true;
    },
    onClose: () => {
      if (saved) done(`Devolución registrada en la venta ${sale.code}.`);
      else if (stale) done(staleMessage(sale), { stale });
    },
  });
  rows[0]?.input.focus();
}
