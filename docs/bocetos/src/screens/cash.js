// Caja: apertura con fondo fijo, salidas para gastos, cierre con efectivo contado, y reapertura del administrador.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { field, textArea, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { TODAY, cashWithdrawals, closings, settings } from '../data.js';
import { cashSummary, listState, store } from '../store.js';
import { currentUser, openCash, registerWithdrawal } from '../actions.js';
import { emptyState, money, pageHead, pagedTable, summaryRow } from '../ui.js';

function withdrawalModal(refresh) {
  const amount = textInput({ inputmode: 'decimal' });
  const reason = textArea({ maxlength: 200 });
  const f = {
    amount: field({ label: 'Monto', control: amount }),
    reason: field({ label: 'Motivo', control: reason, hint: 'Por ejemplo: pago de agua, compra de bolsas.' }),
  };
  openModal({
    title: 'Salida de efectivo para gastos',
    size: 'sm',
    body: h('div', { class: 'stack' }, f.amount.el, f.reason.el),
    submitLabel: 'Registrar salida',
    onSubmit: () => {
      let ok = true;
      const a = parseMoney(amount.value);
      f.amount.setError(a.ok ? '' : a.error);
      if (!a.ok) ok = false;
      else if (a.value === 0) {
        f.amount.setError('El monto tiene que ser mayor que 0.');
        ok = false;
      } else if (a.value > cashSummary().expected) {
        f.amount.setError(`En la gaveta debería haber ${money(cashSummary().expected)}. La salida no puede pasar de eso.`);
        ok = false;
      }
      f.reason.setError(reason.value.trim() ? '' : 'Ingresar el motivo de la salida.');
      if (!reason.value.trim()) ok = false;
      if (!ok) return false;
      registerWithdrawal(a.value, reason.value.trim());
      toast('Salida registrada');
      setTimeout(refresh);
    },
  });
}

function reopenModal(closing, refresh) {
  const reason = textArea({ maxlength: 200 });
  const f = field({ label: 'Motivo', control: reason });
  openModal({
    title: `Reabrir el cierre del ${closing.date}`,
    size: 'sm',
    body: h(
      'div',
      { class: 'stack' },
      h('p', {}, 'El cierre vuelve a quedar abierto para corregirlo. La reapertura queda en la auditoría con el motivo.'),
      f.el,
    ),
    submitLabel: 'Reabrir cierre',
    onSubmit: () => {
      if (!reason.value.trim()) {
        f.setError('Ingresar el motivo de la reapertura.');
        return false;
      }
      closing.reopened = true;
      if (closing.date === TODAY) {
        Object.assign(store.cash, { open: true, closed: false });
      }
      toast('Cierre reabierto');
      setTimeout(refresh);
    },
  });
}

function closingsPanel(refresh) {
  const isAdmin = store.role === 'administrador';
  return h(
    'section',
    { class: 'panel' },
    h(
      'div',
      { class: 'panel-head' },
      h('h2', {}, 'Cierres anteriores'),
      isAdmin ? null : h('p', { class: 'muted small' }, 'Un cierre hecho no se cambia. Solo el administrador lo reabre.'),
    ),
    pagedTable({
      state: listState('cierres'),
      caption: 'Cierres anteriores',
      rows: [...closings].sort((a, b) => b.date.localeCompare(a.date)),
      empty: emptyState('Todavía no hay cierres.'),
      columns: [
        { label: 'Fecha', render: (c) => c.date },
        { label: 'Cerró', render: (c) => c.user },
        { label: 'Esperado', num: true, render: (c) => money(c.expected) },
        { label: 'Contado', num: true, render: (c) => money(c.counted) },
        { label: 'Diferencia', num: true, render: (c) => differenceText(c.counted - c.expected) },
        {
          label: 'Acciones',
          render: (c) => {
            if (c.reopened) return h('div', { class: 'cell-actions' }, h('span', { class: 'chip chip-neutral' }, 'Reabierto'));
            if (!isAdmin) return '';
            return h(
              'div',
              { class: 'cell-actions' },
              h('button', { type: 'button', class: 'btn btn-small', onclick: () => reopenModal(c, refresh) }, 'Reabrir'),
            );
          },
        },
      ],
    }),
  );
}

function differenceText(diff) {
  if (diff === 0) return 'Cuadra';
  return diff > 0 ? `Sobran ${money(diff)}` : `Faltan ${money(-diff)}`;
}

export function renderCash(container, { refresh }) {
  const cash = store.cash;
  if (cash.closed) {
    container.replaceChildren(
      pageHead('Caja', `Hoy ${TODAY}`),
      h(
        'section',
        { class: 'panel' },
        emptyState('La caja de hoy ya se cerró. Si hay que corregir algo, el administrador puede reabrir el cierre en la lista de abajo.'),
      ),
      closingsPanel(refresh),
    );
    return;
  }
  if (!cash.open) {
    container.replaceChildren(
      pageHead('Caja', `Hoy ${TODAY}`),
      h(
        'section',
        { class: 'panel' },
        emptyState(
          `La caja de hoy está cerrada. Se abre con el fondo fijo de ${money(settings.cashFund)}; la primera venta o el primer abono del día también la abren.`,
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary',
              onclick: () => {
                openCash();
                toast('Caja abierta');
                refresh();
              },
            },
            'Abrir caja',
          ),
        ),
      ),
      closingsPanel(refresh),
    );
    return;
  }
  const s = cashSummary();
  const counted = textInput({ inputmode: 'decimal' });
  const countedField = field({
    label: 'Efectivo contado en la gaveta',
    control: counted,
    hint: 'Contar billetes y monedas, fondo incluido.',
  });
  const difference = h('div', { 'aria-live': 'polite' });
  counted.addEventListener('input', () => {
    const c = parseMoney(counted.value, { required: false });
    difference.replaceChildren(
      c.ok && c.value !== null ? summaryRow('Diferencia', differenceText(c.value - s.expected), { strong: true }) : '',
    );
  });
  const closeButton = h('button', { type: 'button', class: 'btn btn-primary' }, 'Cerrar caja');
  closeButton.addEventListener('click', () => {
    const c = parseMoney(counted.value);
    if (!c.ok) {
      countedField.setError(c.error === 'Ingresar el monto.' ? 'Ingresar el efectivo contado.' : c.error);
      counted.focus();
      return;
    }
    countedField.setError('');
    openModal({
      title: 'Cerrar la caja de hoy',
      size: 'sm',
      body: h(
        'div',
        { class: 'stack' },
        summaryRow('Esperado', money(s.expected)),
        summaryRow('Contado', money(c.value)),
        summaryRow('Diferencia', differenceText(c.value - s.expected), { strong: true }),
        h('p', {}, 'Un cierre hecho no se cambia. Solo el administrador lo puede reabrir.'),
      ),
      submitLabel: 'Cerrar caja',
      onSubmit: () => {
        closings.push({ date: TODAY, expected: s.expected, counted: c.value, user: currentUser(), reopened: false });
        Object.assign(store.cash, { open: false, closed: true });
        toast('Caja cerrada');
        setTimeout(refresh);
      },
    });
  });

  const today = cashWithdrawals.filter((w) => w.at.startsWith(TODAY));
  container.replaceChildren(
    pageHead(
      'Caja',
      `Abierta hoy ${cash.openedAt.slice(11)} con ${money(cash.fund)}`,
      h('button', { type: 'button', class: 'btn', onclick: () => withdrawalModal(refresh) }, 'Salida para gastos'),
    ),
    h(
      'div',
      { class: 'cash-grid' },
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'resumen' },
        h('h2', { id: 'resumen' }, 'Resumen del día'),
        h('h3', {}, 'Ventas'),
        Object.entries(s.byMethod).map(([m, v]) => summaryRow(m, money(v))),
        h('h3', {}, 'Abonos de clientes'),
        Object.entries(s.credit).map(([m, v]) => summaryRow(m, money(v))),
        h('h3', {}, 'Efectivo en la gaveta'),
        summaryRow('Fondo fijo', money(cash.fund)),
        summaryRow('Ventas en efectivo', money(s.byMethod.Efectivo)),
        summaryRow('Abonos en efectivo', money(s.credit.Efectivo)),
        summaryRow('Devoluciones', `-${money(s.returns)}`),
        summaryRow('Salidas para gastos', `-${money(s.withdrawals)}`),
        summaryRow('Efectivo esperado', money(s.expected), { strong: true }),
      ),
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'cierre' },
        h('h2', { id: 'cierre' }, 'Cierre'),
        countedField.el,
        difference,
        h('div', { class: 'actions-row actions-end' }, closeButton),
      ),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Salidas para gastos de hoy')),
      pagedTable({
        state: listState('salidas'),
        caption: 'Salidas para gastos de hoy',
        rows: today,
        empty: emptyState(
          'Sin salidas hoy.',
          h('button', { type: 'button', class: 'btn', onclick: () => withdrawalModal(refresh) }, 'Registrar una salida'),
        ),
        columns: [
          { label: 'Hora', render: (w) => w.at.slice(11) },
          { label: 'Motivo', render: (w) => w.reason },
          { label: 'Registró', render: (w) => w.user },
          { label: 'Monto', num: true, render: (w) => money(w.amount) },
        ],
      }),
    ),
    closingsPanel(refresh),
  );
}
