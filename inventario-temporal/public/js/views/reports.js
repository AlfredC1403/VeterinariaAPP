import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { createDatePicker } from '../ui/datepicker.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { loadListState, saveListState, session } from '../state.js';
import { DEFAULT_PAGE_SIZE } from '../shared/constants.js';
import { formatCount } from '../shared/format.js';
import { dataTable, money, pageHead, today } from './common.js';

// Cada sucursal es una columna. Las filas son datos que se pueden comparar aunque cada una tenga sus
// propios productos: totales, alertas y categorías, que son las mismas en todas.
function branchColumns(branches, render, { total = true } = {}) {
  return [
    ...branches.map((b) => ({ label: b.name, num: true, render: (row) => render(row, b.id) })),
    total ? { label: 'Total', num: true, render: (row) => h('strong', {}, render(row, null)) } : null,
  ].filter(Boolean);
}

const labelColumn = (label) => ({ label, className: 'cell-wrap', render: (row) => h('span', { class: 'cell-title' }, row.label) });

// Un conteo de productos con alerta abre el inventario de esa sucursal con ese filtro.
function countLink(count, branchId, status) {
  const text = formatCount(count);
  if (!branchId || !status || count === 0) return text;
  return h('a', { class: 'report-link', href: `#/inventario?sucursal=${branchId}&estado=${status}` }, text);
}

function withNote(value, note) {
  return note ? h('div', {}, value, h('div', { class: 'muted small' }, note)) : value;
}

function stockRows(settings) {
  const { expiryRedDays: red, expiryYellowDays: yellow } = settings;
  const count = (key, status) => (s, branchId) => countLink(s[key], branchId, status);
  return [
    {
      label: 'Valor al costo',
      value: (s) => withNote(money(s.costCents), s.withoutCost ? `${formatCount(s.withoutCost)} sin costo` : null),
    },
    {
      label: 'Valor a precio de venta',
      value: (s) => withNote(money(s.saleCents), s.withoutPrice ? `${formatCount(s.withoutPrice)} sin precio` : null),
    },
    { label: 'Productos activos', value: count('products', 'all') },
    { label: 'Con existencia', value: count('withStock') },
    { label: 'Con lotes vencidos', value: count('expired', 'expired') },
    { label: `Vencen en ${red} días o menos`, value: count('red', 'red') },
    { label: `Vencen en ${red + 1} a ${yellow} días`, value: count('yellow', 'yellow') },
    { label: 'Con existencia baja', value: count('low', 'low') },
    { label: 'Agotados', value: count('out', 'out') },
  ];
}

function stockTable(report) {
  const rows = stockRows(session.me.settings);
  const cell = (row, branchId) => row.value(branchId ? report.stock.byBranch[branchId] : report.stock.total, branchId);
  return dataTable({
    caption: 'Existencia por sucursal',
    rows,
    columns: [labelColumn('Dato'), ...branchColumns(report.branches, cell)],
    rowClass: (row) => (row.label.startsWith('Valor') ? 'report-row-strong' : ''),
  });
}

function categoryTable(report) {
  const state = loadListState('reports-categories', { page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const el = h('div', {});
  const cell = (category, branchId) => {
    const value = branchId ? category.byBranch[branchId] : category.total;
    const products = value.products === 1 ? '1 producto' : `${formatCount(value.products)} productos`;
    const withoutCost = value.withoutCost ? `, ${formatCount(value.withoutCost)} sin costo` : '';
    return h('div', {}, money(value.costCents), h('div', { class: 'muted small' }, products + withoutCost));
  };
  function draw() {
    const total = report.categories.length;
    const pages = Math.max(1, Math.ceil(total / state.pageSize));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * state.pageSize;
    el.replaceChildren(
      dataTable({
        caption: 'Valor al costo por categoría',
        rows: report.categories.slice(start, start + state.pageSize),
        columns: [
          { label: 'Categoría', className: 'cell-wrap', render: (c) => h('span', { class: 'cell-title' }, c.name) },
          ...branchColumns(report.branches, cell),
        ],
      }),
      pagination({
        total,
        page: state.page,
        pageSize: state.pageSize,
        pages,
        onChange: (changes) => {
          Object.assign(state, changes);
          saveListState('reports-categories', state);
          draw();
        },
      }),
    );
  }
  draw();
  return el;
}

function movementRows() {
  const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${formatCount(n)} ${many}`);
  return [
    { label: 'Entradas', value: (m) => formatCount(m.entries) },
    {
      label: 'Costo de las entradas',
      value: (m) => withNote(money(m.entryCostCents), m.entriesWithoutCost ? `${formatCount(m.entriesWithoutCost)} sin costo` : null),
    },
    ...session.me.outputReasons.map((reason) => ({
      label: `Salidas: ${reason.toLowerCase()}`,
      value: (m) => formatCount(m.outputs[reason] ?? 0),
    })),
    {
      label: 'Ventas del período, al precio de venta actual',
      value: (m) =>
        withNote(money(m.saleCents), m.salesWithoutPrice ? plural(m.salesWithoutPrice, 'venta sin precio', 'ventas sin precio') : null),
    },
    { label: 'Anulaciones', value: (m) => formatCount(m.voids) },
  ];
}

function firstOfMonth(iso) {
  return `${iso.slice(0, 8)}01`;
}

function movementsSection() {
  const period = loadListState('reports-period', { from: firstOfMonth(today()), to: today() });
  const from = createDatePicker({ label: 'Desde', value: period.from, today, onChange: applyDates });
  const to = createDatePicker({ label: 'Hasta', value: period.to, today, onChange: applyDates });
  const fromField = field({ label: 'Desde', control: from });
  const toField = field({ label: 'Hasta', control: to });
  const results = h('div', {});

  // Igual que en Movimientos: se aplican las dos fechas visibles juntas.
  function applyDates() {
    let fromError = from.error();
    let toError = to.error();
    if (!fromError && !toError) {
      if (!from.value) fromError = 'Seleccionar la fecha Desde.';
      else if (!to.value) toError = 'Seleccionar la fecha Hasta.';
      else if (from.value > to.value) toError = 'La fecha Hasta tiene que ser igual o posterior a Desde.';
    }
    fromField.setError(fromError);
    toField.setError(toError);
    if (fromError || toError) return hideResults();
    Object.assign(period, { from: from.value, to: to.value });
    saveListState('reports-period', period);
    load();
  }

  let loadToken = 0;
  // Con una fecha mal escrita, la tabla del período anterior haría creer que es la de las fechas nuevas.
  function hideResults() {
    loadToken++;
    results.replaceChildren(h('p', { class: 'muted' }, 'Corregir las fechas para ver los movimientos.'));
  }

  async function load() {
    results.replaceChildren(loadingState('Cargando movimientos...'));
    const token = ++loadToken;
    let report;
    try {
      report = await api('/api/reports/movements', { query: { from: period.from, to: period.to } });
    } catch (error) {
      if (token !== loadToken) return;
      results.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    const rows = movementRows();
    const cell = (row, branchId) => row.value(branchId ? report.byBranch[branchId] : report.total);
    results.replaceChildren(
      dataTable({
        caption: 'Movimientos por sucursal',
        rows,
        columns: [labelColumn('Movimiento'), ...branchColumns(report.branches, cell)],
      }),
      h(
        'p',
        { class: 'muted small' },
        'No cuenta las entradas y salidas que después se anularon. Las ventas se calculan con el precio de venta que cada producto tiene hoy.',
      ),
    );
  }

  const el = h(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'report-movements-title' },
    h('div', { class: 'panel-head' }, h('h2', { id: 'report-movements-title' }, 'Movimientos del período')),
    h('div', { class: 'toolbar' }, fromField.el, toField.el),
    results,
  );
  return { el, load };
}

export async function renderReports(container, { refresh }) {
  const body = h('div', {}, loadingState('Cargando reportes...'));
  container.replaceChildren(
    pageHead('Reportes', `Inventario de todas las sucursales al ${today()}. Cada sucursal tiene sus propios productos.`),
    body,
  );
  let report;
  try {
    report = await api('/api/reports/inventory');
  } catch (error) {
    body.replaceChildren(errorState(error, refresh));
    return;
  }
  if (report.branches.length === 0) {
    body.replaceChildren(
      h('section', { class: 'panel' }, emptyState('Todavía no hay sucursales activas. El superadmin las crea en Administración.')),
    );
    return;
  }
  if (report.stock.total.products === 0) {
    body.replaceChildren(
      h(
        'section',
        { class: 'panel' },
        emptyState(
          'Todavía no hay productos en ninguna sucursal. El reporte se llena al crear productos en Inventario.',
          h('a', { class: 'btn btn-primary', href: '#/inventario' }, 'Ir a Inventario'),
        ),
      ),
    );
    return;
  }
  const movements = movementsSection();
  body.replaceChildren(
    h(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'report-stock-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'report-stock-title' }, 'Existencia de hoy')),
      stockTable(report),
      h(
        'p',
        { class: 'muted small' },
        'Los valores suman la existencia de cada producto por su precio actual. Un número con enlace abre esos productos en el inventario de la sucursal.',
      ),
    ),
    h(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'report-categories-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'report-categories-title' }, 'Valor al costo por categoría')),
      categoryTable(report),
    ),
    movements.el,
  );
  await movements.load();
}
