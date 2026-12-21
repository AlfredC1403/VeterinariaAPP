import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { fitMoney } from '../ui/fit-money.js';
import { attentionChanged } from '../ui/attention.js';
import { errorState, loadingState } from '../ui/states.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { alertSummaryItems } from '../shared/inventory.js';
import { rememberAlertFilter } from './inventory.js';
import { formatCount, formatTime, splitMoney } from '../shared/format.js';
import { clockBehindMessage, differenceText } from '../shared/cash.js';

// "L" pequeña y la cifra grande, como en los bocetos: la cifra es lo que se lee primero. El signo va delante, como en
// formatMoney: hoy puede quedar en negativo si se devuelve una venta de otro día.
function bigMoney(cents) {
  const { sign, amount } = splitMoney(cents);
  return fitMoney(h('span', { class: 'stat-value' }, sign, h('small', {}, 'L'), amount));
}

// Vendido hoy: ventas no anuladas de hoy menos lo devuelto hoy. Abre Ventas registradas.
function soldTile(summary) {
  return h(
    'a',
    { class: 'stat-tile is-hero fit-money-box', href: '#/ventas' },
    h(
      'span',
      { class: 'stat-head' },
      h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon('receipt')),
      h('span', { class: 'stat-label' }, 'Vendido hoy'),
    ),
    bigMoney(summary.soldCents),
    h(
      'span',
      { class: 'stat-note' },
      `${summary.count === 1 ? '1 venta' : `${formatCount(summary.count)} ventas`}. Ya restadas las anuladas y las devoluciones.`,
    ),
  );
}

// Caja de hoy: el efectivo que debería haber en la gaveta, o qué falta hacer con la caja. Abre Caja.
function cashTile(status) {
  const session = status.session;
  const text = (value) => h('span', { class: 'stat-value is-text' }, value);
  const content = {
    open: () => [
      bigMoney(session.summary.expectedCashCents),
      `Efectivo esperado en la gaveta. Abierta a las ${formatTime(session.openedAt)}.`,
    ],
    stale: () => [
      text(['Abierta desde el ', h('span', { class: 'nowrap' }, session.businessDate)]),
      'Cerrarla con el efectivo contado antes de abrir la de hoy.',
    ],
    closed: () => [text('Cerrada'), `${differenceText(session.closing.differenceCents)}. Se puede reabrir con un motivo.`],
    clock: () => [text('Revisar la fecha'), clockBehindMessage(status.today, session.businessDate)],
    none: () => [text('Sin abrir'), 'Se abre con el fondo fijo antes de la primera venta o abono.'],
  }[status.state]();
  const [value, note] = content;
  return h(
    'a',
    { class: 'stat-tile is-plain fit-money-box', href: '#/caja' },
    h(
      'span',
      { class: 'stat-head' },
      h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon('cash')),
      h('span', { class: 'stat-label' }, 'Caja de hoy'),
    ),
    value,
    h('span', { class: 'stat-note' }, note),
  );
}

// Cada alerta lleva a Inventario con su filtro puesto. Con 0 queda en gris: no pide atención.
function alertItem({ alert, count, label, tone }) {
  return h(
    'li',
    { class: `alert-item tone-${tone}${count > 0 ? ' has-items' : ''}` },
    h(
      'a',
      { href: '#/inventario', onclick: () => rememberAlertFilter(alert) },
      h('span', { class: 'alert-count num' }, String(count)),
      h('span', { class: 'visually-hidden' }, count === 1 ? ' producto ' : ' productos '),
      h('span', { class: 'alert-label' }, label),
      h('span', { class: 'alert-go', 'aria-hidden': 'true' }, icon('chevronRight')),
    ),
  );
}

export function renderHome(main) {
  const alerts = h('div', {}, loadingState('Cargando las alertas...'));
  const soldSlot = h('div', { class: 'dash-slot' }, loadingState('Cargando lo vendido hoy...'));
  const cashSlot = h('div', { class: 'dash-slot' }, loadingState('Cargando la caja de hoy...'));

  // Cada recuadro carga y falla por su cuenta: si la caja no responde, Vendido hoy se sigue viendo.
  async function loadTile(slot, request, tile) {
    try {
      slot.replaceChildren(tile(await request()));
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      slot.replaceChildren(errorState({ retry: () => loadTile(slot, request, tile) }));
    }
  }

  async function load() {
    try {
      const summary = await call('inventory.summary', {});
      alerts.replaceChildren(h('ul', { class: 'alert-list' }, alertSummaryItems(summary).map(alertItem)));
      attentionChanged(summary.attention);
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      alerts.replaceChildren(errorState({ retry: load }));
    }
  }

  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Inicio')),
    h('div', { class: 'dash-top' }, soldSlot, cashSlot),
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'home-alerts' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', { id: 'home-alerts' }, 'Requiere atención'),
        h('a', { href: '#/inventario', class: 'btn btn-small', onclick: () => rememberAlertFilter('all') }, 'Ver todo el inventario'),
      ),
      h('p', { class: 'muted small' }, 'Productos activos de esta sucursal. Cada recuadro abre el inventario con esa alerta.'),
      alerts,
    ),
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'home-status' },
      h('h2', { id: 'home-status' }, 'Base de la aplicación lista'),
      h('p', {}, 'Los datos se guardan en esta computadora y la aplicación funciona sin internet.'),
      h('p', { class: 'muted' }, 'Los reportes se agregan en una próxima versión.'),
    ),
  );
  load();
  loadTile(soldSlot, () => call('sales.summary', {}), soldTile);
  loadTile(cashSlot, () => call('cash.status'), cashTile);
}
