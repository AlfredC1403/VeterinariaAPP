import { h } from '../ui/dom.js';
import { createListScreen } from '../ui/list-screen.js';
import { createSelect } from '../ui/select.js';
import { createCategoryFilter } from '../ui/category-filter.js';
import { formatQuantityWithUnit, todayLocal } from '../shared/format.js';
import { can } from '../shared/permissions.js';
import { listMemory } from '../shared/pagination.js';
import { ITEM_SEARCH } from '../shared/items.js';
import { alertFilterOptions, daysLeftText, EXPIRY_LABELS, LOW_LABEL, OUT_OF_STOCK_LABEL } from '../shared/inventory.js';

const LIST_KEY = 'inventario';
// Hasta que llega la configuración, las opciones del filtro Alerta usan los días con que se instala la app.
const DEFAULT_ALERT_SETTINGS = { warningDays: 90, urgentDays: 30, minQuantityMilli: null };

// Semáforo de un lote o de un producto: "Vence pronto: 2026-12-01". La forma del punto y el texto dicen el estado.
export function expiryChip(status, expiresOn = null, daysLeft = null) {
  const date = expiresOn && status !== 'none' ? `: ${expiresOn}` : '';
  const title = daysLeft === null ? null : daysLeftText(daysLeft);
  return h('span', { class: `chip chip-${status}`, title }, `${EXPIRY_LABELS[status]}${date}`);
}

// Agotado o por acabarse; null si la existencia está bien.
export function stockChip({ stockMilli, low }) {
  if (stockMilli <= 0) return h('span', { class: 'chip chip-low' }, OUT_OF_STOCK_LABEL);
  if (low) return h('span', { class: 'chip chip-low' }, LOW_LABEL);
  return null;
}

// Alertas de un producto: su lote más próximo a vencer, si está en alerta, y su existencia.
function alertChips(item) {
  const expiry = ['expired', 'red', 'yellow'].includes(item.expiryStatus)
    ? expiryChip(item.expiryStatus, item.nextExpiry, item.daysLeft)
    : null;
  const stock = stockChip(item);
  return expiry || stock ? h('span', { class: 'chips' }, expiry, stock) : null;
}

// Abre Inventario con un filtro de alerta, desde Inicio: búsqueda, categoría y página vuelven a empezar; el tamaño de
// página elegido se conserva.
export function rememberAlertFilter(alert) {
  const { pageSize } = listMemory.restore(LIST_KEY);
  listMemory.save(LIST_KEY, { pageSize, filters: { status: 'active', categoryId: 'all', alert } });
}

export function renderInventory(main, { user }) {
  const category = createCategoryFilter({ onChange: () => list.reload({ page: 1 }) });
  let alertSettings = DEFAULT_ALERT_SETTINGS;
  const alert = createSelect({
    ariaLabel: 'Alerta',
    options: alertFilterOptions(alertSettings),
    value: 'all',
    onChange: () => list.reload({ page: 1 }),
  });
  alert.el.classList.add('select-wide');
  const title = h('h1', { tabindex: '-1' }, 'Inventario');
  // Hasta que llega la lista, la fecha de hoy de esta computadora; la lista trae la de la sucursal.
  const subtitle = h('p', { class: 'muted' }, `Existencias al ${todayLocal()}`);
  const list = createListScreen({
    listKey: LIST_KEY,
    api: 'inventory.list',
    loadingText: 'Cargando el inventario...',
    search: ITEM_SEARCH,
    filters: [category.filter, { key: 'alert', select: alert, initial: 'all' }],
    extraArgs: (state) => ({
      categoryId: category.categoryId(state),
      alert: state.filters.alert,
    }),
    table,
    empty: emptyContent,
    focusFallback: title,
  });
  category.restore(list.savedFilter('categoryId'));
  alert.setValue(list.savedFilter('alert'));

  // Las opciones de Alerta dicen los días de la configuración, que llegan con cada lista.
  function updateAlertOptions(settings) {
    subtitle.textContent = `Existencias al ${settings.today}`;
    const next = { warningDays: settings.warningDays, urgentDays: settings.urgentDays, minQuantityMilli: settings.minQuantityMilli };
    if (JSON.stringify(next) === JSON.stringify(alertSettings)) return;
    alertSettings = next;
    alert.setOptions(alertFilterOptions(alertSettings));
  }

  function emptyContent({ filtered, clear }) {
    if (filtered) return { message: 'Ningún producto coincide con la búsqueda o los filtros. Probar con otra palabra.', action: clear };
    return {
      message: 'Todavía no hay productos. Crearlos en Productos para registrar su mercadería.',
      action: h('a', { href: '#/productos', class: 'btn btn-primary' }, 'Ir a Productos'),
    };
  }

  function table(data) {
    updateAlertOptions(data.settings);
    const rows = data.rows.map((p) =>
      h(
        'tr',
        {},
        h('td', { class: 'nowrap' }, p.code),
        h(
          'td',
          {},
          h('a', { href: `#/inventario/${p.id}` }, p.name),
          p.active ? null : h('span', { class: 'muted small' }, ' (desactivado)'),
        ),
        h('td', {}, p.categoryName),
        h('td', { class: 'num nowrap' }, formatQuantityWithUnit(p.stockMilli, p.unitName)),
        h('td', {}, alertChips(p)),
      ),
    );
    return h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('caption', { class: 'visually-hidden' }, 'Existencias de la sucursal'),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            ['Código', 'Producto', 'Categoría', 'Existencia', 'Alertas'].map((t) =>
              h('th', { scope: 'col', class: t === 'Existencia' ? 'num' : null }, t),
            ),
          ),
        ),
        h('tbody', {}, rows),
      ),
    );
  }

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, title, subtitle),
      can(user, 'inventory.entry') ? h('a', { href: '#/entrada', class: 'btn btn-primary' }, 'Registrar mercadería') : null,
    ),
    list.filtersEl,
    list.results,
  );
  list.showLoading();
  category.load().then(() => list.reload());
}
