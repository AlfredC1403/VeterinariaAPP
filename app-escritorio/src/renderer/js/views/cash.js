import { h } from '../ui/dom.js';
import { textInput } from '../ui/list-filters.js';
import { formFields } from '../ui/form.js';
import { openModal } from '../ui/modal.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { rowActions, rowButton } from '../ui/row-actions.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatDateTime, formatMoney, formatSignedMoney, formatTime } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { cleanText, moneyTextProblem } from '../shared/items.js';
import { can } from '../shared/permissions.js';
import { listMemory } from '../shared/pagination.js';
import { METHOD_ORDER, PAYMENT_METHODS, reasonProblem, REASON_MAX } from '../shared/sales.js';
import { CASH_NOTE_MAX, CASH_STATES, clockBehindMessage, differenceText, incomeByMethod, noteProblem } from '../shared/cash.js';

const LIST_KEY = 'caja';
const STATE_CHIPS = { open: 'chip-ok', stale: 'chip-yellow', closed: 'chip-none', none: 'chip-none', clock: 'chip-red' };

const moneyInput = (value = '') => textInput({ inputmode: 'decimal', maxlength: 18, value });
const reasonInput = () => textInput({ maxlength: REASON_MAX + 10 });
const stateChip = (state) => h('span', { class: `chip ${STATE_CHIPS[state]}` }, CASH_STATES[state]);
const countText = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

// Modal con campos que resuelve una promesa al cerrarse: true si se guardó. Así el paso siguiente (por ejemplo,
// abrir la caja después de cerrar la de ayer) abre su modal cuando este ya se cerró, nunca encima (RD-17).
function formModal({ title, size, intro, defs, submitLabel, danger = false, extra = null, send, onReady }) {
  return new Promise((resolve) => {
    const fields = formFields(defs);
    let saved = null;
    const modal = openModal({
      title,
      size,
      submitLabel,
      danger,
      body: h('div', { class: 'stack' }, intro ?? null, extra, fields.els),
      onSubmit: async () => {
        if (!fields.validate()) return false;
        try {
          saved = await send(fields.values());
        } catch (error) {
          if (fields.showError(error)) return false;
          throw error;
        }
        return true;
      },
      onClose: () => resolve(saved),
    });
    if (!modal) resolve(null);
    else onReady?.(fields);
  });
}

// Abrir la caja de hoy con el fondo fijo ya escrito; se puede corregir si se contó otro monto.
export function openCashModal(fixedFundCents) {
  const id = crypto.randomUUID();
  return formModal({
    title: 'Abrir caja',
    size: 'sm',
    submitLabel: 'Abrir caja',
    intro: h(
      'p',
      {},
      'Contar el efectivo de la gaveta antes de la primera venta del día. Las ventas, los abonos y las salidas de hoy quedan en esta caja.',
    ),
    defs: [
      {
        name: 'fund',
        label: 'Fondo de apertura (L)',
        input: moneyInput(fixedFundCents === null ? '' : centsToPlain(fixedFundCents)),
        hint:
          fixedFundCents === null
            ? 'El fondo fijo no está definido en Configuración.'
            : 'Es el fondo fijo de Configuración. Cambiarlo si se contó otro monto.',
        check: (v) => moneyTextProblem(v, { empty: 'Ingresar el fondo con que se abre la caja.' }),
      },
    ],
    send: (v) => call('cash.open', { id, openingFundCents: parseMoney(v.fund).value }).then((r) => r.session),
  }).then((session) => {
    if (session) toast(`Caja del ${session.businessDate} abierta.`);
    return session;
  });
}

// Cerrar la caja con el efectivo contado. La diferencia se ve mientras se escribe.
export function closeCashModal(session) {
  const id = crypto.randomUUID();
  const expected = session.summary.expectedCashCents;
  const difference = h('p', { class: 'cash-difference', 'aria-live': 'polite' });
  const counted = moneyInput();
  const showDifference = () => {
    const parsed = parseMoney(counted.value);
    difference.textContent = counted.value.trim() && parsed.ok ? `Diferencia: ${differenceText(parsed.value - expected)}` : '';
  };
  counted.addEventListener('input', showDifference);
  return formModal({
    title: `Cerrar la caja del ${session.businessDate}`,
    size: 'md',
    submitLabel: 'Cerrar caja',
    intro: h(
      'p',
      { class: 'sale-total checkout-total' },
      h('span', {}, 'Efectivo esperado'),
      h('strong', { class: 'num' }, formatMoney(expected)),
    ),
    extra: h(
      'p',
      { class: 'muted small' },
      'Fondo, más ventas y abonos en efectivo, menos devoluciones y salidas. El cierre ya no cambia después.',
    ),
    defs: [
      {
        name: 'counted',
        label: 'Efectivo contado en la gaveta (L)',
        input: counted,
        check: (v) => moneyTextProblem(v, { empty: 'Ingresar el efectivo contado en la gaveta.' }),
      },
      {
        name: 'note',
        label: 'Nota (opcional)',
        input: textInput({ maxlength: CASH_NOTE_MAX + 10 }),
        hint: 'Por ejemplo, por qué falta o sobra efectivo.',
        check: (v) => noteProblem(v),
      },
    ],
    onReady: (fields) => fields.els[0].after(difference),
    send: (v) =>
      call('cash.close', { id, countedCashCents: parseMoney(v.counted).value, note: cleanText(v.note) || null }).then((r) => r.session),
  }).then((closed) => {
    if (closed) toast(`Caja del ${closed.businessDate} cerrada. ${differenceText(closed.closing.differenceCents)}.`);
    return closed;
  });
}

function withdrawalModal() {
  const id = crypto.randomUUID();
  return formModal({
    title: 'Registrar salida para gastos',
    size: 'sm',
    submitLabel: 'Registrar salida',
    defs: [
      {
        name: 'amount',
        label: 'Monto (L)',
        input: moneyInput(),
        check: (v) => moneyTextProblem(v, { empty: 'Ingresar el monto de la salida.', zero: 'El monto tiene que ser mayor que 0.' }),
      },
      {
        name: 'reason',
        label: 'Motivo',
        input: reasonInput(),
        hint: 'Por ejemplo, pago de agua o gasolina.',
        check: (v) => reasonProblem(v, 'salida'),
      },
    ],
    send: (v) => call('cash.withdraw', { id, amountCents: parseMoney(v.amount).value, reason: v.reason }),
  });
}

function voidWithdrawalModal(withdrawal) {
  const id = crypto.randomUUID();
  return formModal({
    title: 'Anular la salida',
    size: 'sm',
    danger: true,
    submitLabel: 'Anular salida',
    intro: h(
      'p',
      {},
      `${formatMoney(withdrawal.amountCents)} por "${withdrawal.reason}". El monto vuelve al efectivo esperado y la salida queda en la caja, marcada como anulada.`,
    ),
    defs: [{ name: 'reason', label: 'Motivo de la anulación', input: reasonInput(), check: (v) => reasonProblem(v, 'anulación') }],
    send: (v) => call('cash.voidWithdrawal', { id, withdrawalId: withdrawal.id, reason: v.reason }),
  });
}

function reopenModal(session) {
  const id = crypto.randomUUID();
  return formModal({
    title: `Reabrir la caja del ${session.businessDate}`,
    size: 'sm',
    submitLabel: 'Reabrir caja',
    intro: h(
      'p',
      {},
      'El cierre queda guardado como estaba, con lo contado. Después de registrar lo que falte, la caja se vuelve a cerrar y se cuenta de nuevo.',
    ),
    defs: [{ name: 'reason', label: 'Motivo de la reapertura', input: reasonInput(), check: (v) => reasonProblem(v, 'reapertura') }],
    send: (v) => call('cash.reopen', { id, sessionId: session.id, reason: v.reason }).then((r) => r.session),
  }).then((reopened) => {
    if (reopened) toast(`Caja del ${reopened.businessDate} reabierta.`);
    return reopened;
  });
}

function infoModal({ title, message, actionLabel }) {
  return new Promise((resolve) => {
    let accepted = false;
    const modal = openModal({
      title,
      size: 'sm',
      body: h('p', {}, message),
      submitLabel: actionLabel,
      busyLabel: actionLabel,
      onSubmit: () => {
        accepted = true;
      },
      onClose: () => resolve(accepted),
    });
    if (!modal) resolve(false);
  });
}

// La caja de otro día que sigue abierta: pide cerrarla con lo contado y después abrir la de hoy. Devuelve la caja
// de hoy abierta, o null si se dejó para después.
export async function closeStaleCash(status) {
  const go = await infoModal({
    title: 'Caja de otro día abierta',
    message: `La caja del ${status.session.businessDate} sigue abierta. Cerrarla con el efectivo contado antes de abrir la de hoy.`,
    actionLabel: 'Cerrar esa caja',
  });
  if (!go || !(await closeCashModal(status.session))) return null;
  return openCashModal(status.fixedFundCents);
}

// Antes de vender, abonar, devolver o anular: si la caja de hoy no está abierta, la pide abrir (y antes cerrar la de
// ayer, o reabrir la de hoy si ya se cerró). Devuelve true si al final hay caja abierta para seguir. Quien llega aquí
// ya vende o cobra, y esos puestos también abren, cierran y reabren la caja.
export async function ensureCashOpen() {
  let status;
  try {
    status = await call('cash.status');
  } catch (error) {
    if (!(error instanceof ApiError)) reportError(error);
    toast(error instanceof ApiError ? error.message : 'No se pudo revisar la caja. Intentar de nuevo.', { type: 'error' });
    return false;
  }
  if (status.state === 'open') return true;
  if (status.state === 'clock') {
    toast(clockBehindMessage(status.today, status.session.businessDate), { type: 'error' });
    return false;
  }
  if (status.state === 'stale') return Boolean(await closeStaleCash(status));
  if (status.state === 'closed') {
    const go = await infoModal({
      title: 'La caja de hoy ya se cerró',
      message: 'Para registrar algo más hoy, reabrir el cierre con un motivo. Después hay que cerrarla de nuevo.',
      actionLabel: 'Reabrir la caja',
    });
    return Boolean(go && (await reopenModal(status.session)));
  }
  return Boolean(await openCashModal(status.fixedFundCents));
}

function cashTable(caption, rows, foot = []) {
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'cash-table' },
      h('caption', { class: 'visually-hidden' }, caption),
      h(
        'tbody',
        {},
        rows
          .filter(Boolean)
          .map(([label, value]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num nowrap' }, value))),
      ),
      foot.length
        ? h(
            'tfoot',
            {},
            foot
              .filter(Boolean)
              .map(([label, value]) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num nowrap' }, value))),
          )
        : null,
    ),
  );
}

// Cuadre del efectivo: de dónde sale lo esperado y, si está cerrada, lo contado y la diferencia.
function balancePanel(summary, closing) {
  const s = summary;
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'cash-balance' },
    h('h2', { id: 'cash-balance' }, 'Cuadre del efectivo'),
    cashTable(
      'Cuadre del efectivo',
      [
        ['Fondo de apertura', formatMoney(s.openingFundCents)],
        ['Ventas en efectivo', formatSignedMoney(s.sales.byMethod.cash)],
        ['Abonos en efectivo', formatSignedMoney(s.creditPayments.byMethod.cash)],
        ['Devoluciones en efectivo', formatSignedMoney(-s.returns.cashCents)],
        ['Salidas para gastos', formatSignedMoney(-s.withdrawals.totalCents)],
        s.earlierVoids.count ? ['Anulaciones de ventas o abonos de otros días', formatSignedMoney(-s.earlierVoids.byMethod.cash)] : null,
      ],
      [
        ['Efectivo esperado', h('strong', {}, formatMoney(s.expectedCashCents))],
        closing ? ['Efectivo contado', formatMoney(closing.countedCashCents)] : null,
        closing ? ['Diferencia', h('strong', {}, differenceText(closing.differenceCents))] : null,
      ],
    ),
  );
}

function methodsPanel(summary) {
  const income = incomeByMethod(summary);
  const earlier = summary.earlierVoids.count > 0;
  const head = ['Método', 'Ventas', 'Abonos', ...(earlier ? ['Anulado de otros días'] : []), 'Total'];
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'cash-methods' },
    h('h2', { id: 'cash-methods' }, 'Por método de pago'),
    h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('caption', { class: 'visually-hidden' }, 'Ventas y abonos por método de pago'),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            head.map((t) => h('th', { scope: 'col', class: t === 'Método' ? null : 'num' }, t)),
          ),
        ),
        h(
          'tbody',
          {},
          METHOD_ORDER.map((m) =>
            h(
              'tr',
              {},
              h('th', { scope: 'row' }, PAYMENT_METHODS[m]),
              h('td', { class: 'num nowrap' }, formatMoney(summary.sales.byMethod[m])),
              h('td', { class: 'num nowrap' }, formatMoney(summary.creditPayments.byMethod[m])),
              earlier ? h('td', { class: 'num nowrap' }, formatSignedMoney(-summary.earlierVoids.byMethod[m])) : null,
              h('td', { class: 'num nowrap' }, h('strong', {}, formatMoney(income[m]))),
            ),
          ),
        ),
      ),
    ),
  );
}

function dayPanel(summary) {
  const s = summary;
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'cash-day' },
    h('h2', { id: 'cash-day' }, 'Movimientos del día'),
    cashTable('Movimientos del día', [
      [`Ventas (${countText(s.sales.count, 'venta', 'ventas')})`, formatMoney(s.sales.totalCents)],
      s.sales.creditCents ? ['De eso, quedó a crédito', formatMoney(s.sales.creditCents)] : null,
      [`Abonos (${countText(s.creditPayments.count, 'abono', 'abonos')})`, formatMoney(s.creditPayments.totalCents)],
      [`Devoluciones (${countText(s.returns.count, 'devolución', 'devoluciones')})`, formatMoney(s.returns.totalCents)],
      s.returns.creditCents ? ['De eso, bajó deudas de clientes', formatMoney(s.returns.creditCents)] : null,
      s.voidedSales.count ? [`Ventas anuladas en esta caja (${s.voidedSales.count})`, formatMoney(s.voidedSales.totalCents)] : null,
    ]),
    h('p', { class: 'muted small' }, 'Las ventas anuladas en la misma caja no cuentan en las ventas ni en el efectivo.'),
  );
}

function withdrawalsPanel(session, { user, onChange }) {
  const voidable = session.state !== 'closed' && can(user, 'cash.withdraw');
  const rows = session.withdrawals.map((w) =>
    h(
      'tr',
      { class: w.void ? 'is-voided' : null },
      h('td', { class: 'nowrap' }, formatTime(w.createdAt)),
      h('td', { class: 'cell-wrap' }, w.reason, w.void ? h('span', { class: 'cell-note' }, `Anulada: ${w.void.reason}`) : null),
      h('td', {}, w.userName),
      h('td', { class: 'num nowrap' }, h('span', { class: w.void ? 'sale-total-voided' : null }, formatMoney(w.amountCents))),
      voidable
        ? h(
            'td',
            {},
            w.void
              ? null
              : rowActions(
                  w.id,
                  [
                    rowButton(
                      'Anular salida',
                      w.reason,
                      async () => {
                        if (await voidWithdrawalModal(w)) {
                          toast('Salida anulada.');
                          onChange();
                        }
                      },
                      { danger: true },
                    ),
                  ],
                  { compact: true },
                ),
          )
        : null,
    ),
  );
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'cash-withdrawals' },
    h('h2', { id: 'cash-withdrawals' }, 'Salidas para gastos'),
    rows.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h('caption', { class: 'visually-hidden' }, 'Salidas para gastos'),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Hora', 'Motivo', 'Registró', 'Monto', ...(voidable ? ['Acciones'] : [])].map((t) =>
                  h(
                    'th',
                    { scope: 'col', class: t === 'Monto' ? 'num' : null },
                    t === 'Acciones' ? h('span', { class: 'visually-hidden' }, t) : t,
                  ),
                ),
              ),
            ),
            h('tbody', {}, rows),
          ),
        )
      : h('p', { class: 'muted' }, 'Sin salidas en esta caja.'),
  );
}

function closingsPanel(session) {
  if (!session.closings.length) return null;
  return h(
    'section',
    { class: 'panel', 'aria-labelledby': 'cash-closings' },
    h('h2', { id: 'cash-closings' }, session.closings.length > 1 ? 'Cierres' : 'Cierre'),
    h(
      'ul',
      { class: 'cash-closings' },
      session.closings.map((c) =>
        h(
          'li',
          {},
          h(
            'p',
            {},
            `${formatDateTime(c.createdAt)} · Cerró ${c.userName}. Contado ${formatMoney(c.countedCashCents)}, esperado ${formatMoney(c.expectedCashCents)}. `,
            h('strong', {}, differenceText(c.differenceCents)),
            '.',
          ),
          c.note ? h('p', { class: 'muted small' }, `Nota: ${c.note}`) : null,
          c.reopening
            ? h(
                'p',
                { class: 'muted small' },
                `Reabierta el ${formatDateTime(c.reopening.createdAt)} por ${c.reopening.userName}. Motivo: ${c.reopening.reason}`,
              )
            : null,
        ),
      ),
    ),
  );
}

// Lo de una caja: acciones según su estado, cuadre, métodos, movimientos, salidas y cierres.
function sessionSections(session, { user, onChange }) {
  const run = async (step) => {
    if (await step()) onChange();
  };
  const actions = h(
    'div',
    { class: 'actions-row' },
    session.state === 'open' && can(user, 'cash.withdraw')
      ? h(
          'button',
          {
            type: 'button',
            class: 'btn',
            onclick: () =>
              run(async () => {
                const saved = await withdrawalModal();
                if (saved) toast('Salida registrada.');
                return saved;
              }),
          },
          'Registrar salida',
        )
      : null,
    session.state !== 'closed' && can(user, 'cash.close')
      ? h(
          'button',
          { type: 'button', class: 'btn btn-primary', onclick: () => run(() => closeCashModal(session)) },
          `Cerrar la caja del ${session.businessDate}`,
        )
      : null,
    session.reopenable && can(user, 'cash.reopen')
      ? h('button', { type: 'button', class: 'btn', onclick: () => run(() => reopenModal(session)) }, 'Reabrir la caja')
      : null,
  );
  return [
    h(
      'p',
      { class: 'muted' },
      `Abrió ${session.openedBy} el ${formatDateTime(session.openedAt)}`,
      session.fixedFundCents !== null && session.fixedFundCents !== session.openingFundCents
        ? `, con ${formatMoney(session.openingFundCents)} de fondo (el fondo fijo es ${formatMoney(session.fixedFundCents)}).`
        : '.',
    ),
    actions.children.length ? actions : null,
    session.state === 'stale'
      ? h(
          'p',
          { class: 'form-warning', role: 'note' },
          'Esta caja es de otro día y sigue abierta. Cerrarla con el efectivo contado para abrir la de hoy.',
        )
      : null,
    h('div', { class: 'cash-grid' }, balancePanel(session.summary, session.closing), methodsPanel(session.summary)),
    dayPanel(session.summary),
    withdrawalsPanel(session, { user, onChange }),
    closingsPanel(session),
  ].filter(Boolean);
}

function historyPanel() {
  let state = listMemory.restore(LIST_KEY);
  const body = h('div', { class: 'list-results', 'aria-live': 'polite' }, loadingState('Cargando las cajas...'));
  async function load(patch = {}) {
    state = { ...state, ...patch };
    listMemory.save(LIST_KEY, state);
    try {
      const data = await call('cash.list', { page: state.page, pageSize: state.pageSize });
      if (!data.rows.length) {
        body.replaceChildren(h('p', { class: 'muted' }, 'Todavía no hay cajas. La primera aparece al abrir la caja.'));
        return;
      }
      body.replaceChildren(
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            {},
            h('caption', { class: 'visually-hidden' }, 'Cajas de cada día'),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                ['Día', 'Abrió', 'Estado', 'Esperado', 'Contado', 'Diferencia'].map((t) =>
                  h('th', { scope: 'col', class: ['Esperado', 'Contado'].includes(t) ? 'num' : null }, t),
                ),
              ),
            ),
            h(
              'tbody',
              {},
              data.rows.map((r) =>
                h(
                  'tr',
                  {},
                  h('td', { class: 'nowrap' }, h('a', { href: `#/caja/${r.id}` }, r.businessDate)),
                  h('td', {}, r.openedBy),
                  h(
                    'td',
                    {},
                    stateChip(r.state),
                    r.reopenings ? h('span', { class: 'cell-note' }, countText(r.reopenings, 'reapertura', 'reaperturas')) : null,
                  ),
                  h('td', { class: 'num nowrap' }, r.expectedCashCents === null ? '' : formatMoney(r.expectedCashCents)),
                  h('td', { class: 'num nowrap' }, r.countedCashCents === null ? '' : formatMoney(r.countedCashCents)),
                  h('td', { class: 'nowrap' }, r.differenceCents === null ? '' : differenceText(r.differenceCents)),
                ),
              ),
            ),
          ),
        ),
        pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => load(next) }),
      );
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      body.replaceChildren(errorState({ retry: () => load() }));
    }
  }
  load();
  return h('section', { class: 'panel', 'aria-labelledby': 'cash-history' }, h('h2', { id: 'cash-history' }, 'Cajas de cada día'), body);
}

// Caja: la de hoy (o la de ayer sin cerrar) y la lista de cajas anteriores.
export function renderCash(main, { user }) {
  const holder = h('div', { class: 'wide-panels stack' }, loadingState('Cargando la caja...'));
  const title = h('h1', { tabindex: '-1' }, 'Caja');
  main.replaceChildren(holder);

  async function load({ focus = false } = {}) {
    let status;
    try {
      status = await call('cash.status');
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      holder.replaceChildren(errorState({ retry: () => load() }));
      return;
    }
    const session = ['none', 'clock'].includes(status.state) ? null : status.session;
    const head = h(
      'div',
      { class: 'page-head' },
      h('div', {}, title, h('p', { class: 'muted' }, session ? `Caja del ${session.businessDate}` : `Hoy, ${status.today}`)),
      stateChip(status.state),
    );
    const clockWarning = h(
      'p',
      { class: 'form-warning', role: 'alert' },
      status.state === 'clock' ? clockBehindMessage(status.today, status.session.businessDate) : '',
    );
    const content =
      status.state === 'clock'
        ? [clockWarning]
        : session
          ? sessionSections(session, { user, onChange: () => load({ focus: true }) })
          : [
              emptyState({
                message:
                  status.fixedFundCents === null
                    ? 'La caja de hoy no está abierta. Abrirla para registrar ventas, abonos y salidas.'
                    : `La caja de hoy no está abierta. Se abre con el fondo fijo de ${formatMoney(status.fixedFundCents)}.`,
                action: can(user, 'cash.open')
                  ? {
                      label: 'Abrir caja',
                      onClick: async () => {
                        if (await openCashModal(status.fixedFundCents)) load({ focus: true });
                      },
                    }
                  : null,
              }),
            ];
    holder.replaceChildren(head, ...content, historyPanel());
    if (focus) title.focus();
  }
  load();
}

export function renderCashDetail(main, { user, id }) {
  const holder = h('div', { class: 'wide-panels stack' }, loadingState('Cargando la caja...'));
  main.replaceChildren(h('p', {}, h('a', { href: '#/caja', class: 'back-link' }, 'Volver a Caja')), holder);

  async function load({ focus = false } = {}) {
    try {
      const session = await call('cash.get', { id });
      const title = h('h1', { tabindex: '-1' }, `Caja del ${session.businessDate}`);
      holder.replaceChildren(
        h('div', { class: 'page-head' }, h('div', {}, title), stateChip(session.state)),
        ...sessionSections(session, { user, onChange: () => load({ focus: true }) }),
      );
      if (focus) title.focus();
    } catch (error) {
      if (error instanceof ApiError && error.code !== 'session_closed') {
        holder.replaceChildren(emptyState({ message: error.message, action: h('a', { href: '#/caja', class: 'btn' }, 'Ir a Caja') }));
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      holder.replaceChildren(errorState({ retry: () => load() }));
    }
  }
  load();
}
