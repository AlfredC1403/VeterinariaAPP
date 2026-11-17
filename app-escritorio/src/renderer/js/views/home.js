import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { attentionChanged } from '../ui/attention.js';
import { errorState, loadingState } from '../ui/states.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { alertSummaryItems } from '../shared/inventory.js';
import { rememberAlertFilter } from './inventory.js';
import { formatCount, splitMoney } from '../shared/format.js';

// "L" pequeña y la cifra grande, como en los bocetos: la cifra es lo que se lee primero. El signo va delante, como en
// formatMoney: hoy puede quedar en negativo si se devuelve una venta de otro día.
function bigMoney(cents) {
  const { sign, amount } = splitMoney(cents);
  return [sign, h('small', {}, 'L'), amount];
}

// Vendido hoy: ventas no anuladas de hoy menos lo devuelto hoy. Abre Ventas registradas.
function soldTile(summary) {
  return h(
    'a',
    { class: 'stat-tile is-hero', href: '#/ventas' },
    h(
      'span',
      { class: 'stat-head' },
      h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon('receipt')),
      h('span', { class: 'stat-label' }, 'Vendido hoy'),
    ),
    h('span', { class: 'stat-value' }, bigMoney(summary.soldCents)),
    h(
      'span',
      { class: 'stat-note' },
      `${summary.count === 1 ? '1 venta' : `${formatCount(summary.count)} ventas`}. Ya restadas las anuladas y las devoluciones.`,
    ),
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
  const sold = h('div', { class: 'dash-top' }, loadingState('Cargando lo vendido hoy...'));

  async function loadSales() {
    try {
      sold.replaceChildren(soldTile(await call('sales.summary', {})));
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      sold.replaceChildren(errorState({ retry: loadSales }));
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
    sold,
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
      h('p', { class: 'muted' }, 'Caja, clientes y reportes se agregan en las próximas versiones.'),
    ),
  );
  load();
  loadSales();
}
