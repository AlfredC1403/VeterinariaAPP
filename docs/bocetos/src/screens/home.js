// Inicio: alertas de la propuesta (2.5) y estado de la caja del día.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { icon } from '../icons.js';
import { TODAY, items, settings } from '../data.js';
import { listState, store } from '../store.js';
import { lotStatus, money, pageHead, stockOf, summaryRow } from '../ui.js';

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

export function renderHome(container) {
  const c = alertCounts();
  const cash = store.cash;
  const cashPanel = h(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'cash-title' },
    h('div', { class: 'panel-head' }, h('h2', { id: 'cash-title' }, 'Caja de hoy'), h('a', { href: '#/caja' }, 'Ir a caja')),
    cash.closed
      ? h('p', {}, 'La caja de hoy ya se cerró.')
      : cash.open
        ? summaryRow(`Abierta desde ${cash.openedAt.slice(11)} con fondo`, money(cash.fund))
        : h('p', {}, `Cerrada. Se abre con la primera venta o el primer abono del día, con el fondo fijo de ${money(settings.cashFund)}.`),
  );
  container.replaceChildren(
    pageHead(
      'Inicio',
      `Hoy ${TODAY}`,
      h('a', { href: '#/entrada', class: 'btn' }, 'Registrar mercadería'),
      h('a', { href: '#/vender', class: 'btn btn-primary' }, 'Vender'),
    ),
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'alerts-title' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', { id: 'alerts-title' }, 'Requiere atención'),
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
    cashPanel,
  );
}
