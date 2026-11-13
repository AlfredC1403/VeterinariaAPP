// Inicio: lo del día (ventas, caja y lo que deben los clientes) y las alertas de la propuesta (2.5).
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { formatCount, formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { icon } from '../icons.js';
import { TODAY, items, settings } from '../data.js';
import { cashSummary, daySummary, listState, store } from '../store.js';
import { lotStatus, money, pageHead, stockOf } from '../ui.js';

// Cuenta productos por estado; un producto con lotes en dos estados cuenta en los dos.
export function alertCounts() {
  const counts = { expired: 0, red: 0, yellow: 0, low: 0 };
  // Un producto desactivado no sale en la lista de Inventario que abre cada alerta, así que tampoco cuenta aquí.
  for (const item of items.filter((i) => i.kind === 'product' && i.active !== false)) {
    const states = new Set(item.lots.filter((l) => l.qty > 0 && l.expiresOn).map(lotStatus));
    for (const s of ['expired', 'red', 'yellow']) if (states.has(s)) counts[s] += 1;
    if (stockOf(item) <= settings.minQty) counts.low += 1;
  }
  return counts;
}

function alertItem(count, label, status, iconName) {
  return h(
    'li',
    { class: `alert-item tone-${status === 'yellow' ? 'warning' : 'danger'}${count > 0 ? ' has-items' : ''}` },
    h(
      'a',
      {
        href: '#/inventario',
        onclick: () => {
          Object.assign(listState('inventario'), { status, page: 1 });
        },
      },
      h('span', { class: 'alert-icon' }, icon(iconName)),
      h('span', { class: 'alert-text' }, h('span', { class: 'alert-count' }, String(count)), h('span', { class: 'alert-label' }, label)),
    ),
  );
}

const plural = (n, one, many) => `${formatCount(n)} ${n === 1 ? one : many}`;

function statTile(href, label, value, note) {
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'stat-tile stat-link', href },
      h('span', { class: 'stat-label' }, label),
      h('span', { class: 'stat-value' }, value),
      h('span', { class: 'stat-note small muted' }, note),
    ),
  );
}

function cashTile() {
  const cash = store.cash;
  if (cash.closed) return statTile('#/caja', 'Efectivo en caja', 'Cerrada', 'La caja de hoy ya se cerró.');
  if (!cash.open) {
    return statTile('#/caja', 'Efectivo en caja', 'Sin abrir', [
      'Se abre con la primera venta o abono, con un fondo de ',
      h('span', { class: 'nowrap' }, money(settings.cashFund)),
      '.',
    ]);
  }
  return statTile('#/caja', 'Efectivo en caja', money(cashSummary().expected), `Abierta desde ${cash.openedAt.slice(11)}.`);
}

export function renderHome(container) {
  const c = alertCounts();
  const day = daySummary();
  container.replaceChildren(
    pageHead(
      'Inicio',
      `Hoy ${TODAY}`,
      h('a', { href: '#/entrada', class: 'btn' }, 'Registrar mercadería'),
      h('a', { href: '#/vender', class: 'btn btn-primary' }, 'Vender'),
    ),
    h(
      'section',
      { class: 'home-section', 'aria-labelledby': 'today-title' },
      h('h2', { id: 'today-title', class: 'section-title' }, 'Hoy en la sucursal'),
      h(
        'ul',
        { class: 'stat-grid stat-list' },
        statTile(
          '#/ventas',
          'Vendido hoy',
          money(day.sold),
          `${plural(day.count, 'venta', 'ventas')}. El monto ya resta anuladas y devoluciones.`,
        ),
        cashTile(),
        statTile('#/clientes', 'Por cobrar a clientes', money(day.receivable), `${plural(day.debtors, 'cliente', 'clientes')} con saldo.`),
      ),
    ),
    h(
      'section',
      { class: 'home-section', 'aria-labelledby': 'alerts-title' },
      h(
        'div',
        { class: 'section-head' },
        h('h2', { id: 'alerts-title', class: 'section-title' }, 'Requiere atención'),
        h(
          'a',
          { href: '#/inventario', onclick: () => Object.assign(listState('inventario'), { status: 'all', page: 1 }) },
          'Ver todos los productos',
        ),
      ),
      h(
        'ul',
        { class: 'alert-list' },
        alertItem(c.expired, 'con lotes vencidos', 'expired', 'expired'),
        alertItem(c.red, `vencen en ${settings.redDays} días o menos`, 'red', 'expiring'),
        alertItem(c.yellow, `vencen en ${settings.redDays + 1} a ${settings.yellowDays} días`, 'yellow', 'expiring'),
        alertItem(c.low, `por acabarse, ${formatQuantity(settings.minQty)} o menos`, 'low', 'low'),
      ),
    ),
  );
}
