import { h } from '../ui/dom.js';
import { barChart, columnChart, statTile } from '../ui/charts.js';
import { session } from '../state.js';
import { formatCount } from '../shared/format.js';
import { foldTail } from '../shared/chart-scale.js';
import { money } from './common.js';

const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${formatCount(n)} ${many}`);

function tiles(inventory, movements) {
  const stock = inventory.stock.total;
  const { expiryRedDays: red } = session.me.settings;
  const sales = movements.total.outputs.Venta ?? 0;
  return h(
    'div',
    { class: 'stat-grid' },
    statTile({
      label: 'Valor al costo hoy',
      value: money(stock.costCents),
      note: stock.withoutCost ? `${plural(stock.withoutCost, 'producto', 'productos')} con existencia sin costo` : null,
    }),
    statTile({
      label: 'Valor a precio de venta hoy',
      value: money(stock.saleCents),
      note: plural(stock.withStock, 'producto con existencia', 'productos con existencia'),
    }),
    statTile({
      label: 'Ventas del período',
      value: money(movements.total.saleCents),
      note: `${plural(sales, 'venta', 'ventas')}, al precio de venta actual`,
    }),
    statTile({
      label: `Vencidos o que vencen en ${plural(red, 'día', 'días')} o menos`,
      value: formatCount(stock.expired + stock.red),
      note: plural(stock.expired, 'vencido', 'vencidos'),
    }),
    statTile({
      label: 'Con existencia baja',
      value: formatCount(stock.low),
      note: plural(stock.out, 'agotado', 'agotados'),
    }),
  );
}

function salesChart(movements) {
  const byDay = movements.salesBucket === 'day';
  return columnChart({
    title: byDay ? 'Ventas por día' : 'Ventas por mes',
    points: movements.sales.map((s) => ({
      axisLabel: s.period,
      name: s.period,
      value: s.saleCents,
      text: money(s.saleCents),
      detail: plural(s.sales, 'venta', 'ventas'),
    })),
    tickText: money,
    emptyText: 'No hay ventas en el período.',
  });
}

const byValue = (a, b) => b.value - a.value || a.label.localeCompare(b.label, 'es');

function branchCostChart(inventory) {
  return barChart({
    title: 'Valor al costo por sucursal',
    rows: inventory.branches
      .map((b) => ({ label: b.name, value: inventory.stock.byBranch[b.id].costCents }))
      .map((r) => ({ ...r, text: money(r.value) }))
      .sort(byValue),
    emptyText: 'Ninguna sucursal tiene existencia con precio de costo.',
  });
}

function branchSalesChart(movements) {
  return barChart({
    title: 'Ventas del período por sucursal',
    rows: movements.branches
      .map((b) => ({ label: b.name, value: movements.byBranch[b.id].saleCents }))
      .map((r) => ({ ...r, text: money(r.value) }))
      .sort(byValue),
    emptyText: 'No hay ventas en el período.',
  });
}

function categoryCostChart(inventory) {
  return barChart({
    title: 'Valor al costo por categoría',
    rows: foldTail(
      inventory.categories
        .map((c) => ({ label: c.name, value: c.total.costCents }))
        .filter((r) => r.value > 0)
        .sort(byValue),
      (count) => `Otras ${formatCount(count)} categorías`,
    ).map((r) => ({ ...r, text: money(r.value) })),
    emptyText: 'Ninguna categoría tiene existencia con precio de costo.',
  });
}

function outputsChart(movements) {
  return barChart({
    title: 'Salidas del período por motivo',
    rows: session.me.outputReasons
      .map((reason) => ({ label: reason, value: movements.total.outputs[reason] ?? 0 }))
      .filter((r) => r.value > 0)
      .map((r) => ({ ...r, text: plural(r.value, 'salida', 'salidas') }))
      .sort(byValue),
    emptyText: 'No hay salidas en el período.',
  });
}

const chartPanel = (chart, wide = false, note = null) =>
  h('section', { class: `panel${wide ? ' chart-wide' : ''}` }, chart, note ? h('p', { class: 'muted small' }, note) : null);

const MONTH_NOTE = 'Cada columna es un mes; el primero y el último pueden estar incompletos.';

// Con una sola sucursal o una sola categoría, la gráfica por sucursal o por categoría sería una barra sola:
// ese dato ya está en los recuadros de arriba.
export function renderDashboard(inventory, movements, filters) {
  const severalBranches = inventory.branches.length > 1;
  return h(
    'div',
    { class: 'stack' },
    tiles(inventory, movements),
    h(
      'div',
      { class: 'chart-grid' },
      chartPanel(salesChart(movements), true, movements.salesBucket === 'month' ? MONTH_NOTE : null),
      severalBranches ? chartPanel(branchSalesChart(movements)) : null,
      severalBranches ? chartPanel(branchCostChart(inventory)) : null,
      filters.categoryId ? null : chartPanel(categoryCostChart(inventory)),
      chartPanel(outputsChart(movements)),
    ),
  );
}
