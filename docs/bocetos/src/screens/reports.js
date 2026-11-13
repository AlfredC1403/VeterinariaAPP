// Los 11 reportes de la propuesta (2.8) con sus columnas, para aprobarlas. Período, tabla paginada y descarga.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createSelect } from '../../../../inventario-temporal/public/js/ui/select.js';
import { createDatePicker } from '../../../../inventario-temporal/public/js/ui/datepicker.js';
import { field } from '../../../../inventario-temporal/public/js/ui/field.js';
import { formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { TODAY, adjustments, cashWithdrawals, closings, creditPayments, customers, items, sales, settings } from '../data.js';
import { customerBalance, lineNet, listState, saleCredit } from '../store.js';
import { emptyState, itemById, lotStatus, money, pageHead, pagedTable, qty, stockOf, summaryRow } from '../ui.js';

const inPeriod = (at, p) => at.slice(0, 10) >= p.from && at.slice(0, 10) <= p.to;
const activeSales = (p) => sales.filter((s) => s.status === 'activa' && inPeriod(s.at, p));

// Lo vendido de cada línea ya sin su parte del descuento al total y sin lo devuelto, para que la suma coincida con lo
// cobrado. Lo devuelto se resta en el período de la venta, no en el de la devolución.
export function soldLines(p) {
  return activeSales(p).flatMap((s) =>
    s.lines.map((l, i) => {
      const net = lineNet(s, i);
      const returned = l.returned ?? 0;
      return { ...l, qty: l.qty - returned, net: net - Math.round((net * returned) / l.qty), sale: s, item: itemById(l.itemId) };
    }),
  );
}

// Aproximación de los bocetos: costo del lote más antiguo. En la app la ganancia usa el costo del lote del que salió
// cada unidad (plan, Fase 9).
function lineCost(l) {
  if (l.item.kind === 'service') return null;
  const unit = l.item.saleUnits.find((u) => u.key === l.unitKey);
  return Math.round((l.item.lots[0].cost * l.qty * unit.factor) / 1_000_000);
}

export function groupByItem(lines) {
  const map = new Map();
  for (const l of lines) {
    const row = map.get(l.itemId) ?? { item: l.item, qty: 0, total: 0, cost: 0 };
    const unit = l.item.saleUnits?.find((u) => u.key === l.unitKey);
    row.qty += unit ? Math.round((l.qty * unit.factor) / 1000) : l.qty;
    row.total += l.net;
    row.cost += lineCost(l) ?? 0;
    map.set(l.itemId, row);
  }
  return [...map.values()];
}

const qtyOf = (r) => {
  if (r.item.kind !== 'service') return qty(r.qty, r.item.baseUnit);
  return `${formatQuantity(r.qty)} ${r.qty === 1000 ? 'servicio' : 'servicios'}`;
};

export const REPORTS = [
  {
    key: 'cierre',
    name: 'Cierre de caja',
    columns: [
      { label: 'Fecha', render: (c) => c.date },
      { label: 'Cerró', render: (c) => c.user },
      { label: 'Esperado', num: true, render: (c) => money(c.expected) },
      { label: 'Contado', num: true, render: (c) => money(c.counted) },
      { label: 'Diferencia', num: true, render: (c) => money(c.counted - c.expected) },
    ],
    rows: (p) => closings.filter((c) => c.date >= p.from && c.date <= p.to),
  },
  {
    key: 'ventas',
    name: 'Ventas',
    columns: [
      { label: 'Producto o servicio', render: (r) => r.item.name },
      { label: 'Tipo', render: (r) => (r.item.kind === 'service' ? 'Servicio' : 'Producto') },
      { label: 'Cantidad', num: true, render: qtyOf },
      { label: 'Vendido', num: true, render: (r) => money(r.total) },
    ],
    rows: (p) => groupByItem(soldLines(p)).sort((a, b) => a.item.kind.localeCompare(b.item.kind) || b.total - a.total),
    totals: (rows) => {
      const products = rows.filter((r) => r.item.kind === 'product').reduce((s, r) => s + r.total, 0);
      const services = rows.filter((r) => r.item.kind === 'service').reduce((s, r) => s + r.total, 0);
      return [
        summaryRow('Productos', money(products)),
        summaryRow('Servicios', money(services)),
        summaryRow('Total vendido', money(products + services), { strong: true }),
      ];
    },
  },
  {
    key: 'ganancia',
    name: 'Ganancia',
    columns: [
      { label: 'Producto', render: (r) => r.item.name },
      { label: 'Vendido', num: true, render: (r) => money(r.total) },
      { label: 'Costo', num: true, render: (r) => money(r.cost) },
      { label: 'Ganancia', num: true, render: (r) => money(r.total - r.cost) },
    ],
    rows: (p) => groupByItem(soldLines(p).filter((l) => l.item.kind === 'product')),
    totals: (rows, p) => {
      const services = groupByItem(soldLines(p).filter((l) => l.item.kind === 'service')).reduce((s, r) => s + r.total, 0);
      const gain = rows.reduce((s, r) => s + r.total - r.cost, 0);
      return [
        summaryRow('Ganancia en productos', money(gain), { strong: true }),
        summaryRow('Servicios, aparte y sin costo', money(services)),
      ];
    },
  },
  {
    key: 'cobrar',
    name: 'Cuentas por cobrar',
    dated: false,
    columns: [
      { label: 'Cliente', render: (c) => c.name },
      {
        label: 'Compras a crédito',
        num: true,
        render: (c) => money(sales.filter((s) => s.customerId === c.id && s.status === 'activa').reduce((x, s) => x + saleCredit(s), 0)),
      },
      {
        label: 'Abonos',
        num: true,
        render: (c) => money(creditPayments.filter((a) => a.customerId === c.id).reduce((x, a) => x + a.amount, 0)),
      },
      { label: 'Saldo', num: true, render: (c) => money(customerBalance(c.id)) },
    ],
    rows: () => customers.filter((c) => customerBalance(c.id) > 0),
  },
  {
    key: 'inventario',
    name: 'Inventario',
    dated: false,
    columns: [
      { label: 'Producto', render: (i) => i.name },
      { label: 'Existencia', num: true, render: (i) => qty(stockOf(i), i.baseUnit) },
      { label: 'Valor a costo', num: true, render: (i) => money(i.lots.reduce((s, l) => s + Math.round((l.qty * l.cost) / 1000), 0)) },
    ],
    rows: () => items.filter((i) => i.kind === 'product'),
  },
  {
    key: 'vencer',
    name: 'Por vencer y vencidos',
    dated: false,
    columns: [
      { label: 'Producto', render: (r) => r.item.name },
      { label: 'Lote', render: (r) => r.lot.code || 'Sin lote' },
      { label: 'Vence', render: (r) => r.lot.expiresOn },
      { label: 'Existencia', num: true, render: (r) => qty(r.lot.qty, r.item.baseUnit) },
      { label: 'Dinero en riesgo', num: true, render: (r) => money(Math.round((r.lot.qty * r.lot.cost) / 1000)) },
    ],
    rows: () =>
      items
        .filter((i) => i.kind === 'product')
        .flatMap((item) => item.lots.filter((l) => l.qty > 0 && l.expiresOn && lotStatus(l) !== 'green').map((lot) => ({ item, lot })))
        .sort((a, b) => a.lot.expiresOn.localeCompare(b.lot.expiresOn)),
  },
  {
    key: 'acabarse',
    name: 'Por acabarse',
    dated: false,
    columns: [
      { label: 'Producto', render: (i) => i.name },
      { label: 'Existencia', num: true, render: (i) => qty(stockOf(i), i.baseUnit) },
      { label: 'Cantidad mínima', num: true, render: () => formatQuantity(settings.minQty) },
    ],
    rows: () => items.filter((i) => i.kind === 'product' && stockOf(i) <= settings.minQty),
  },
  {
    key: 'masvendidos',
    name: 'Más vendidos',
    columns: [
      { label: 'Producto o servicio', render: (r) => r.item.name },
      { label: 'Cantidad', num: true, render: (r) => (r.qty ? qtyOf(r) : 'Sin movimiento') },
      { label: 'Vendido', num: true, render: (r) => money(r.total) },
    ],
    rows: (p) => {
      const sold = groupByItem(soldLines(p)).sort((a, b) => b.total - a.total);
      const still = items.filter((i) => !sold.some((r) => r.item === i)).map((item) => ({ item, qty: 0, total: 0 }));
      return [...sold, ...still];
    },
  },
  {
    key: 'descuentos',
    name: 'Descuentos y devoluciones',
    columns: [
      { label: 'Venta', render: (r) => r.sale.number },
      { label: 'Fecha', render: (r) => r.at },
      { label: 'Qué', render: (r) => r.what },
      { label: 'Quién', render: (r) => r.user },
      { label: 'Monto', num: true, render: (r) => money(r.amount) },
    ],
    rows: (p) =>
      activeSales(p).flatMap((sale) => {
        const base = { sale, at: sale.at, user: sale.user };
        return [
          ...sale.lines
            .filter((l) => l.discount)
            .map((l) => ({ ...base, kind: 'descuento', what: `Descuento a ${itemById(l.itemId).name}`, amount: l.discount })),
          ...(sale.totalDiscount ? [{ ...base, kind: 'descuento', what: 'Descuento al total', amount: sale.totalDiscount }] : []),
          ...sale.lines
            .filter((l) => l.suggested && l.suggested !== l.price)
            .map((l) => ({
              ...base,
              kind: 'precio',
              what: `Precio de ${itemById(l.itemId).name} cambiado, sugerido ${money(l.suggested)}`,
              amount: l.price,
            })),
          ...(sale.returns ?? []).map((r) => ({
            ...base,
            at: r.at,
            user: r.user,
            kind: 'devolucion',
            what: `Devolución: ${r.reason}`,
            amount: r.amount,
          })),
        ];
      }),
    totals: (rows) => {
      const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((s, r) => s + r.amount, 0);
      return [summaryRow('Total en descuentos', money(sum('descuento'))), summaryRow('Total devuelto', money(sum('devolucion')))];
    },
  },
  {
    key: 'salidas',
    name: 'Salidas de caja',
    columns: [
      { label: 'Fecha y hora', render: (w) => w.at },
      { label: 'Motivo', render: (w) => w.reason },
      { label: 'Registró', render: (w) => w.user },
      { label: 'Monto', num: true, render: (w) => money(w.amount) },
    ],
    rows: (p) => cashWithdrawals.filter((w) => inPeriod(w.at, p)),
  },
  {
    key: 'perdidas',
    name: 'Pérdidas y ajustes',
    columns: [
      { label: 'Fecha y hora', render: (a) => a.at },
      { label: 'Producto', render: (a) => itemById(a.itemId).name },
      { label: 'Motivo', render: (a) => a.reason },
      { label: 'Registró', render: (a) => a.user },
      { label: 'Cantidad', num: true, render: (a) => qty(a.qty, itemById(a.itemId).baseUnit) },
      { label: 'Costo', num: true, render: (a) => money(Math.round((a.qty * a.cost) / 1000)) },
    ],
    rows: (p) => adjustments.filter((a) => inPeriod(a.at, p)),
  },
];

function periodFor(kind, from, to) {
  if (kind === 'hoy') return { from: TODAY, to: TODAY };
  if (kind === 'mes') return { from: `${TODAY.slice(0, 8)}01`, to: TODAY };
  return { from: from || '0000-01-01', to: to || '9999-12-31' };
}

export function renderReports(container) {
  const state = listState('reportes');
  state.report ??= 'ventas';
  state.period ??= 'mes';
  const report = createSelect({
    ariaLabel: 'Reporte',
    options: REPORTS.map((r) => ({ value: r.key, label: r.name })),
    value: state.report,
    onChange: (v) => {
      state.report = v;
      state.page = 1;
      paint();
    },
  });
  const period = createSelect({
    ariaLabel: 'Período',
    options: [
      { value: 'hoy', label: 'Hoy' },
      { value: 'mes', label: 'Este mes' },
      { value: 'rango', label: 'Rango de fechas' },
    ],
    value: state.period,
    onChange: (v) => {
      state.period = v;
      state.page = 1;
      paint();
    },
  });
  const from = createDatePicker({ value: state.from ?? '', today: TODAY, label: 'Desde', onChange: () => paint() });
  const to = createDatePicker({ value: state.to ?? '', today: TODAY, label: 'Hasta', onChange: () => paint() });
  const fromField = field({ label: 'Desde', control: from });
  const toField = field({ label: 'Hasta', control: to });
  const periodField = field({ label: 'Período', control: period });
  const body = h('div', { class: 'stack' });

  function paint() {
    const def = REPORTS.find((r) => r.key === state.report);
    const dated = def.dated !== false;
    periodField.el.hidden = !dated;
    fromField.el.hidden = toField.el.hidden = !dated || state.period !== 'rango';
    state.from = from.value;
    state.to = to.value;
    fromField.setError(from.error());
    toField.setError(to.error());
    if (dated && state.period === 'rango' && !from.error() && !to.error() && from.value && to.value && from.value > to.value) {
      toField.setError('La fecha final tiene que ser igual o posterior a la inicial.');
      body.replaceChildren();
      return;
    }
    const p = periodFor(state.period, from.error() ? '' : from.value, to.error() ? '' : to.value);
    const rows = def.rows(p);
    body.replaceChildren(
      h(
        'div',
        { class: 'panel-head' },
        h(
          'h2',
          {},
          def.name,
          dated
            ? h(
                'span',
                { class: 'muted small' },
                ` · ${p.from === '0000-01-01' ? 'desde el inicio' : p.from} a ${p.to === '9999-12-31' ? 'hoy' : p.to}`,
              )
            : null,
        ),
        h(
          'div',
          { class: 'actions-row' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              disabled: !rows.length,
              onclick: () => toast('En la app se descarga el reporte en PDF.'),
            },
            'Descargar PDF',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-small',
              disabled: !rows.length,
              onclick: () => toast('En la app se descarga el reporte en Excel.'),
            },
            'Descargar Excel',
          ),
        ),
      ),
      // replaceChildren escribe null como texto: el bloque de totales entra solo si existe.
      ...(def.totals && rows.length ? [h('div', { class: 'report-totals' }, def.totals(rows, p))] : []),
      pagedTable({
        state,
        caption: def.name,
        rows,
        columns: def.columns,
        empty: emptyState('Sin datos en este período. Elegir otro período o un rango de fechas más amplio.'),
      }),
    );
  }

  container.replaceChildren(
    pageHead('Reportes', 'Solo de esta sucursal. En pantalla y para descargar.'),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'toolbar' }, field({ label: 'Reporte', control: report }).el, periodField.el, fromField.el, toField.el),
      body,
    ),
  );
  paint();
}
