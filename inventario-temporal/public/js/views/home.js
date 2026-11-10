import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { can, currentBranch, session } from '../state.js';
import { openEntryModal, openOutputModal, openProductModal } from './forms.js';
import { pageHead, today } from './common.js';

function alertItem(count, label, status, tone, iconName) {
  return h(
    'li',
    { class: `alert-item tone-${tone}${count > 0 ? ' has-items' : ''}` },
    h(
      'a',
      { href: `#/inventario?estado=${status}` },
      h('span', { class: 'alert-icon' }, icon(iconName)),
      h('span', { class: 'alert-text' }, h('span', { class: 'alert-count' }, String(count)), h('span', { class: 'alert-label' }, label)),
    ),
  );
}

// Cada rol ve solo lo que tiene en pantalla: el cajero no tiene administración ni el administrador registra.
function offlineHomeText() {
  const register = 'Las entradas y salidas se pueden registrar: quedan guardadas en este navegador y se suben solas al volver internet.';
  if (can('users.manage')) return `${register} Las alertas, los movimientos, los productos nuevos y la administración necesitan conexión.`;
  if (can('inventory.entry')) return `${register} Las alertas, los movimientos y los productos nuevos necesitan conexión.`;
  return 'Las alertas, los movimientos y la auditoría necesitan conexión.';
}

export async function renderHome(container, { refresh }) {
  const { expiryRedDays, expiryYellowDays } = session.me.settings;
  const body = h('div', {}, loadingState());
  container.replaceChildren(
    pageHead(
      currentBranch()?.name ?? 'Inventario',
      `Hoy ${today()}`,
      can('inventory.output')
        ? h('button', { type: 'button', class: 'btn', onclick: () => openOutputModal({ onDone: refresh }) }, 'Registrar salida')
        : null,
      can('inventory.entry')
        ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openEntryModal({ onDone: refresh }) }, 'Registrar entrada')
        : null,
    ),
    body,
  );
  let alerts;
  try {
    alerts = await api('/api/inventory/alerts', { query: { branchId: session.branchId } });
  } catch (error) {
    body.replaceChildren(
      error.offline
        ? h(
            'section',
            { class: 'panel stack', role: 'status' },
            h('h2', {}, 'Sin conexión'),
            h('p', {}, offlineHomeText()),
            h('p', {}, h('a', { href: '#/inventario' }, 'Ver el inventario guardado en este equipo')),
          )
        : errorState(error, refresh),
    );
    return;
  }
  if (alerts.products === 0) {
    body.replaceChildren(
      h(
        'section',
        { class: 'panel' },
        emptyState(
          can('products.create')
            ? 'Todavía no hay productos en el catálogo.'
            : 'Todavía no hay productos en el catálogo. Aparecen aquí cuando los cajeros los crean.',
          can('products.create')
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-primary',
                  onclick: () => openProductModal({ onDone: (id) => (location.hash = `#/producto/${id}`) }),
                },
                'Crear el primer producto',
              )
            : null,
        ),
      ),
    );
    return;
  }
  const total = alerts.expired + alerts.red + alerts.yellow + alerts.low;
  body.replaceChildren(
    h(
      'section',
      { class: 'panel', 'aria-labelledby': 'alerts-title' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', { id: 'alerts-title' }, total ? 'Requiere atención' : 'Sin alertas'),
        h('a', { href: '#/inventario' }, alerts.products === 1 ? 'Ver el producto' : `Ver los ${alerts.products} productos`),
      ),
      h(
        'ul',
        { class: 'alert-list' },
        alertItem(alerts.expired, 'con lotes vencidos', 'expired', 'danger', 'expired'),
        alertItem(alerts.red, `vencen en ${expiryRedDays} días o menos`, 'red', 'danger', 'expiring'),
        alertItem(alerts.yellow, `vencen en ${expiryRedDays + 1} a ${expiryYellowDays} días`, 'yellow', 'warning', 'expiring'),
        alertItem(alerts.low, 'con existencia baja', 'low', 'warning', 'low'),
        alertItem(alerts.out, 'agotados', 'out', 'warning', 'out'),
      ),
    ),
  );
}
