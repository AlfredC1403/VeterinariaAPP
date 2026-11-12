import { api } from '../api.js';
import { h } from '../ui/dom.js';
import { field, textInput } from '../ui/field.js';
import { createDatePicker } from '../ui/datepicker.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { createSelect } from '../ui/select.js';
import { loadListState, saveListState, session } from '../state.js';
import { periodDays } from '../shared/calendar.js';
import { DEFAULT_PAGE_SIZE, MAX_REPORT_DAYS, MAX_REPORT_DAYS_MESSAGE } from '../shared/constants.js';
import { formatCount } from '../shared/format.js';
import { dataTable, money, pageHead, qty, today } from './common.js';
import { renderDashboard } from './report-dashboard.js';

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
    columns: [labelColumn('Dato'), ...branchColumns(report.branches, cell, { total: report.branches.length > 1 })],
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
          ...branchColumns(report.branches, cell, { total: report.branches.length > 1 }),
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

function movementsTable(report) {
  const rows = movementRows();
  const cell = (row, branchId) => row.value(branchId ? report.byBranch[branchId] : report.total);
  return [
    dataTable({
      caption: 'Movimientos por sucursal',
      rows,
      columns: [labelColumn('Movimiento'), ...branchColumns(report.branches, cell, { total: report.branches.length > 1 })],
    }),
    h(
      'p',
      { class: 'muted small' },
      'No cuenta las entradas y salidas que después se anularon. Las ventas se calculan con el precio de venta que cada producto tiene hoy.',
    ),
  ];
}

// Un renglón por producto, con búsqueda y paginación en el servidor: puede haber cientos.
function productsSection(filters) {
  const state = loadListState('reports-products', { q: '', page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const search = textInput({ value: state.q, maxlength: 100, placeholder: 'Nombre o código' });
  search.setAttribute('type', 'search');
  const results = h('div', {});
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    // Un filtro arriba vuelve a armar la sección; la búsqueda de la sección anterior ya no carga nada.
    timer = setTimeout(() => search.isConnected && update({ q: search.value, page: 1 }), 300);
  });
  function update(changes) {
    Object.assign(state, changes);
    saveListState('reports-products', state);
    load();
  }

  // Sucursal y categoría van debajo del nombre para que la tabla quepa sin desplazarse de lado.
  const severalBranches = !filters.branchId && session.me.branches.length > 1;
  const columns = [
    {
      label: 'Producto',
      className: 'cell-wrap',
      render: (p) =>
        h(
          'div',
          {},
          h('span', { class: 'cell-title' }, p.name),
          h('div', { class: 'muted small' }, [p.code, severalBranches ? p.branchName : null, p.categoryName].filter(Boolean).join(', ')),
        ),
    },
    { label: 'Existencia', num: true, render: (p) => qty(p.stock, p.unit) },
    { label: 'Valor al costo', num: true, render: (p) => (p.costCents === null ? missing(p.stock, 'Sin costo') : money(p.costCents)) },
    {
      label: 'Valor a precio de venta',
      num: true,
      render: (p) => (p.saleCents === null ? missing(p.stock, 'Sin precio') : money(p.saleCents)),
    },
    { label: 'Salidas del período', num: true, render: (p) => qty(p.outputs, p.unit) },
    {
      label: 'Vendido en el período',
      num: true,
      render: (p) => withNote(p.soldCents === null ? 'Sin precio' : money(p.soldCents), p.sold ? qty(p.sold, p.unit) : null),
    },
  ];

  let loadToken = 0;
  async function load() {
    results.replaceChildren(loadingState('Cargando productos...'));
    const token = ++loadToken;
    let data;
    try {
      data = await api('/api/reports/products', {
        query: { ...filterQuery(filters), q: state.q, page: state.page, pageSize: state.pageSize },
      });
    } catch (error) {
      if (token !== loadToken) return;
      results.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    if (state.page > data.pages) return update({ page: data.pages });
    if (data.total === 0) {
      results.replaceChildren(
        emptyState(state.q ? 'Ningún producto coincide con la búsqueda.' : 'No hay productos activos con estos filtros.'),
      );
      return;
    }
    results.replaceChildren(
      dataTable({ caption: 'Productos', rows: data.items, columns }),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, pages: data.pages, onChange: update }),
    );
  }

  const el = h(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'report-products-title' },
    h('div', { class: 'panel-head' }, h('h2', { id: 'report-products-title' }, 'Productos')),
    h(
      'p',
      { class: 'muted small' },
      'Existencia y valor de hoy, y lo que salió de cada producto entre las fechas Desde y Hasta. Solo productos activos.',
    ),
    h('div', { class: 'toolbar' }, field({ label: 'Buscar producto', control: search, className: 'field-search' }).el),
    results,
  );
  return { el, load };
}

// Sin precio solo se avisa si hay existencia: con cero, el valor es cero de todas formas.
function missing(stock, text) {
  return stock > 0 ? h('span', { class: 'muted' }, text) : money(0);
}

function renderDetail(inventory, movements, filters) {
  const products = productsSection(filters);
  const el = h(
    'div',
    {},
    h(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'report-stock-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'report-stock-title' }, 'Existencia de hoy')),
      stockTable(inventory),
      h(
        'p',
        { class: 'muted small' },
        'Los valores suman la existencia de cada producto por su precio actual. Un número con enlace abre esos productos en el inventario de la sucursal.',
      ),
    ),
    filters.categoryId
      ? null
      : h(
          'section',
          { class: 'panel stack', 'aria-labelledby': 'report-categories-title' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'report-categories-title' }, 'Valor al costo por categoría')),
          categoryTable(inventory),
        ),
    h(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'report-movements-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'report-movements-title' }, 'Movimientos del período')),
      movementsTable(movements),
    ),
    products.el,
  );
  return { el, load: products.load };
}

function firstOfMonth(iso) {
  return `${iso.slice(0, 8)}01`;
}

const FILTERS_KEY = 'reports-filters';

// Los filtros se conservan al cambiar de pestaña y hasta cerrar la pestaña del navegador.
// Una sucursal o categoría guardada que ya no existe vuelve a "Todas".
function loadFilters() {
  const filters = loadListState(FILTERS_KEY, { branchId: null, categoryId: null, from: firstOfMonth(today()), to: today() });
  if (!session.me.branches.some((b) => b.id === filters.branchId)) filters.branchId = null;
  if (!session.me.categories.some((c) => c.id === filters.categoryId)) filters.categoryId = null;
  return filters;
}

const filterQuery = (f) => ({ branchId: f.branchId, categoryId: f.categoryId, from: f.from, to: f.to });

function filterBar(filters, { onChange, onInvalid }) {
  // Con una fecha con error, cambiar la sucursal o la categoría no carga: los resultados siguen ocultos.
  let datesInvalid = false;
  const save = () => saveListState(FILTERS_KEY, filters);
  const branch = createSelect({
    options: [{ value: null, label: 'Todas las sucursales' }, ...session.me.branches.map((b) => ({ value: b.id, label: b.name }))],
    value: filters.branchId,
    onChange: (value) => {
      filters.branchId = value;
      save();
      if (!datesInvalid) onChange();
    },
  });
  const category = createSelect({
    options: [
      { value: null, label: 'Todas las categorías' },
      ...session.me.categories.map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (desactivada)` })),
    ],
    value: filters.categoryId,
    onChange: (value) => {
      filters.categoryId = value;
      save();
      if (!datesInvalid) onChange();
    },
  });
  const from = createDatePicker({ label: 'Desde', value: filters.from, today, onChange: applyDates });
  const to = createDatePicker({ label: 'Hasta', value: filters.to, today, onChange: applyDates });
  const fromField = field({ label: 'Desde', control: from });
  const toField = field({ label: 'Hasta', control: to });

  // Igual que en Movimientos: se aplican las dos fechas visibles juntas.
  function applyDates() {
    let fromError = from.error();
    let toError = to.error();
    if (!fromError && !toError) {
      if (!from.value) fromError = 'Seleccionar la fecha Desde.';
      else if (!to.value) toError = 'Seleccionar la fecha Hasta.';
      else if (from.value > to.value) toError = 'La fecha Hasta tiene que ser igual o posterior a Desde.';
      else if (periodDays(from.value, to.value) > MAX_REPORT_DAYS) fromError = MAX_REPORT_DAYS_MESSAGE;
    }
    fromField.setError(fromError);
    toField.setError(toError);
    datesInvalid = Boolean(fromError || toError);
    if (datesInvalid) return onInvalid();
    Object.assign(filters, { from: from.value, to: to.value });
    save();
    onChange();
  }

  return h(
    'div',
    { class: 'report-filters', role: 'group', 'aria-label': 'Filtros de los reportes' },
    field({ label: 'Sucursal', control: branch }).el,
    fromField.el,
    toField.el,
    field({ label: 'Categoría', control: category }).el,
  );
}

const TABS = [
  { key: null, href: '#/reportes', label: 'Reportes' },
  { key: 'detalle', href: '#/reportes/detalle', label: 'Detalle' },
];

export async function renderReports(container, { params }) {
  const tabKey = params.tab === 'detalle' ? 'detalle' : null;
  const filters = loadFilters();
  const body = h('div', { class: 'report-body' });
  container.replaceChildren(
    pageHead('Reportes', 'Inventario de las sucursales. Cada sucursal tiene sus propios productos.'),
    filterBar(filters, { onChange: load, onInvalid: hideResults }),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Secciones de reportes' },
      TABS.map((t) => h('a', { href: t.href, 'aria-current': t.key === tabKey ? 'page' : null }, t.label)),
    ),
    body,
  );

  let loadToken = 0;
  // Con una fecha mal escrita, los datos del período anterior harían creer que son de las fechas nuevas.
  function hideResults() {
    loadToken++;
    body.classList.remove('is-reloading');
    body.replaceChildren(h('section', { class: 'panel' }, emptyState('Corregir las fechas para ver los reportes.')));
  }

  // Al cambiar un filtro, lo anterior queda atenuado mientras carga, sin que la página salte.
  async function load() {
    const token = ++loadToken;
    // Solo se atenúan resultados: un aviso de carga, vacío o error de la página se reemplaza.
    if (body.childElementCount && !body.querySelector(':scope > .state, :scope > .panel > .state')) body.classList.add('is-reloading');
    else body.replaceChildren(loadingState('Cargando reportes...'));
    const query = filterQuery(filters);
    let inventory;
    let movements;
    try {
      [inventory, movements] = await Promise.all([
        api('/api/reports/inventory', { query: { branchId: query.branchId, categoryId: query.categoryId } }),
        api('/api/reports/movements', { query }),
      ]);
    } catch (error) {
      if (token !== loadToken) return;
      body.classList.remove('is-reloading');
      body.replaceChildren(errorState(error, load));
      return;
    }
    if (token !== loadToken) return;
    body.classList.remove('is-reloading');
    if (inventory.stock.total.products === 0) return body.replaceChildren(noProducts(inventory, filters));
    if (tabKey === 'detalle') {
      const detail = renderDetail(inventory, movements, filters);
      body.replaceChildren(detail.el);
      await detail.load();
    } else {
      body.replaceChildren(renderDashboard(inventory, movements, filters));
    }
  }

  await load();
}

function noProducts(inventory, filters) {
  if (inventory.branches.length === 0) {
    return h('section', { class: 'panel' }, emptyState('Todavía no hay sucursales activas. El superadmin las crea en Administración.'));
  }
  if (filters.branchId || filters.categoryId) {
    return h(
      'section',
      { class: 'panel' },
      emptyState('No hay productos activos con estos filtros. Elegir otra sucursal u otra categoría.'),
    );
  }
  return h(
    'section',
    { class: 'panel' },
    emptyState(
      'Todavía no hay productos en ninguna sucursal. El reporte se llena al crear productos en Inventario.',
      h('a', { class: 'btn btn-primary', href: '#/inventario' }, 'Ir a Inventario'),
    ),
  );
}
