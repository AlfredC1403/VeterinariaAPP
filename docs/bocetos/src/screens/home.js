// Inicio: lo del día (ventas, caja y lo que deben los clientes), las alertas de la propuesta (2.5) y un resumen de lotes,
// ventas recientes, existencias bajas, saldos y ventas por día. Todo sale de los mismos datos que usan las demás pantallas.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { formatCount, formatQuantity } from '../../../../inventario-temporal/public/js/shared/format.js';
import { icon } from '../icons.js';
import { TODAY, inDays, items, sales, customers, settings } from '../data.js';
import { cashSummary, daySummary, listState, store, saleTotal, saleCredit, returnedAmount, customerBalance } from '../store.js';
import { dataTable, lotStatus, money, pageHead, qty, stockOf } from '../ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

const activeProducts = () => items.filter((i) => i.kind === 'product' && i.active !== false);

// Cuenta productos por estado; un producto con lotes en dos estados cuenta en los dos.
export function alertCounts() {
  const counts = { expired: 0, red: 0, yellow: 0, low: 0 };
  // Un producto desactivado no sale en la lista de Inventario que abre cada alerta, así que tampoco cuenta aquí.
  for (const item of activeProducts()) {
    const states = new Set(item.lots.filter((l) => l.qty > 0 && l.expiresOn).map(lotStatus));
    for (const s of ['expired', 'red', 'yellow']) if (states.has(s)) counts[s] += 1;
    if (stockOf(item) <= settings.minQty) counts.low += 1;
  }
  return counts;
}

// Productos distintos que piden atención: es el número de la campana y del menú.
export function attentionCount() {
  let total = 0;
  for (const item of activeProducts()) {
    const states = item.lots.filter((l) => l.qty > 0 && l.expiresOn).map(lotStatus);
    if (states.some((s) => s !== 'green') || stockOf(item) <= settings.minQty) total += 1;
  }
  return total;
}

// Los lotes con existencia y fecha de vencimiento, contados por estado.
function lotCounts() {
  const counts = { expired: 0, red: 0, yellow: 0, green: 0 };
  for (const item of activeProducts()) {
    for (const lot of item.lots) {
      if (lot.qty > 0 && lot.expiresOn) counts[lotStatus(lot)] += 1;
    }
  }
  return counts;
}

const plural = (n, one, many) => `${formatCount(n)} ${n === 1 ? one : many}`;

// "L 1,250.00" se parte en la L y el número para mostrar el número grande.
function bigMoney(cents) {
  const text = money(cents);
  const negative = text.startsWith('-');
  return [h('small', {}, 'L'), `${negative ? '-' : ''}${text.replace(/^-?L\s*/, '')}`];
}

function tileIcon(name, tone) {
  return h('span', { class: `tile-icon${tone ? ` is-${tone}` : ''}`, 'aria-hidden': 'true' }, icon(name));
}

function panelHead(id, iconName, tone, title, ...actions) {
  return h('div', { class: 'panel-head has-tile' }, tileIcon(iconName, tone), h('h2', { id }, title), ...actions);
}

function statTile({ href, label, iconName, value, valueClass, note, hero = false }) {
  return h(
    'li',
    {},
    h(
      'a',
      { class: `stat-tile stat-link${hero ? ' is-hero' : ''}`, href },
      h('span', { class: 'stat-head' }, tileIcon(iconName), h('span', { class: 'stat-label' }, label)),
      h('span', { class: `stat-value${valueClass ? ` ${valueClass}` : ''}` }, value),
      h('span', { class: 'stat-note' }, note),
    ),
  );
}

function cashTile() {
  const cash = store.cash;
  const base = { href: '#/caja', label: 'Efectivo en caja', iconName: 'cash', valueClass: 'is-text' };
  if (cash.closed) return statTile({ ...base, value: 'Cerrada', note: 'La caja de hoy ya se cerró.' });
  if (!cash.open) {
    return statTile({
      ...base,
      value: 'Sin abrir',
      note: ['Se abre con la primera venta o abono, con un fondo de ', h('span', { class: 'nowrap' }, money(settings.cashFund)), '.'],
    });
  }
  return statTile({ ...base, valueClass: '', value: bigMoney(cashSummary().expected), note: `Abierta desde ${cash.openedAt.slice(11)}.` });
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
      h('span', { class: 'alert-go', 'aria-hidden': 'true' }, icon('chevronRight')),
    ),
  );
}

// Medidor de lotes: un semicírculo de marcas, una parte por estado del semáforo.
function lotGauge(counts) {
  const parts = [
    ['expired', counts.expired, 'var(--st-expired)'],
    ['red', counts.red, 'var(--st-red)'],
    ['yellow', counts.yellow, 'var(--st-yellow)'],
    ['green', counts.green, 'var(--st-ok)'],
  ];
  const total = parts.reduce((sum, p) => sum + p[1], 0);
  const point = (p) => [(120 - 100 * Math.cos(Math.PI * p)).toFixed(2), (120 - 100 * Math.sin(Math.PI * p)).toFixed(2)];
  const svg = svgEl('svg', { viewBox: '0 0 240 132', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(svgEl('path', { class: 'g-track', d: 'M20 120A100 100 0 0 1 220 120', pathLength: 100 }));
  let from = 0;
  for (const [, n, color] of parts) {
    if (!n || !total) continue;
    const to = from + n / total;
    const [x0, y0] = point(from);
    const [x1, y1] = point(to);
    const arc = svgEl('path', {
      class: 'g-arc',
      d: `M${x0} ${y0}A100 100 0 ${to - from > 0.5 ? 1 : 0} 1 ${x1} ${y1}`,
      pathLength: ((to - from) * 100).toFixed(3),
    });
    arc.style.stroke = color;
    svg.append(arc);
    from = to;
  }
  const percent = total ? Math.round((counts.green / total) * 100) : null;
  const summary = total
    ? `${counts.green} de ${total} lotes con vencimiento están vigentes: ${counts.expired} vencidos, ${counts.red} vencen en ${settings.redDays} días o menos y ${counts.yellow} en ${settings.redDays + 1} a ${settings.yellowDays} días.`
    : 'Ningún lote con existencia lleva fecha de vencimiento.';
  return h(
    'div',
    { class: 'gauge', role: 'img', 'aria-label': summary },
    svg,
    h(
      'div',
      { class: 'gauge-c' },
      h('b', {}, percent === null ? '—' : `${percent} %`),
      h('span', {}, total ? `${counts.green} de ${total} lotes vigentes` : 'Sin lotes con vencimiento'),
    ),
  );
}

function legendRow(color, label, n) {
  return h(
    'li',
    {},
    h('span', { class: 'swatch', style: `background:${color}` }),
    h('span', {}, label),
    h('span', {}, n === 1 ? '1 lote' : `${n} lotes`),
  );
}

function recentSales() {
  const rows = [...sales].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  if (!rows.length) return h('p', { class: 'dash-empty' }, 'Todavía no hay ventas.');
  return dataTable({
    caption: 'Ventas más recientes',
    rows,
    columns: [
      { label: 'Número', render: (s) => h('a', { class: 'cell-title', href: '#/ventas' }, s.number) },
      {
        label: 'Fecha y hora',
        render: (s) =>
          h(
            'span',
            { class: 'cell-stack' },
            h('span', { class: 'nowrap' }, s.at.slice(0, 10)),
            h('span', { class: 'small muted' }, s.at.slice(11)),
          ),
      },
      {
        label: 'Cliente a crédito',
        render: (s) => {
          const customer = s.customerId ? customers.find((c) => c.id === s.customerId) : null;
          return customer
            ? h(
                'span',
                { class: 'cell-stack' },
                h('span', { class: 'cell-title' }, customer.name),
                h('span', { class: 'small muted' }, `A crédito ${money(saleCredit(s))}`),
              )
            : '';
        },
      },
      { label: 'Total', num: true, render: (s) => money(saleTotal(s)) },
      {
        label: 'Estado',
        render: (s) =>
          s.status === 'anulada'
            ? h('span', { class: 'chip chip-expired' }, 'Anulada')
            : s.returns
              ? h('span', { class: 'chip chip-neutral' }, 'Con devolución')
              : h('span', { class: 'chip chip-green' }, 'Activa'),
      },
    ],
  });
}

function lowStock() {
  const rows = activeProducts()
    .map((item) => ({ item, stock: stockOf(item) }))
    .filter((r) => r.stock <= settings.minQty)
    .sort((a, b) => a.stock - b.stock)
    .slice(0, 5);
  if (!rows.length) return h('p', { class: 'dash-empty' }, 'Ningún producto está por acabarse.');
  return h(
    'div',
    {},
    rows.map(({ item, stock }) => {
      const pct = settings.minQty > 0 ? Math.min(100, Math.round((stock / settings.minQty) * 100)) : 0;
      const label = `${qty(stock, item.baseUnit)}, mínimo ${formatQuantity(settings.minQty)}`;
      return h(
        'div',
        { class: 'rowitem' },
        h(
          'div',
          { class: 'top' },
          h('a', { class: 'nm', href: `#/producto/${item.id}` }, item.name),
          stock <= 0 ? h('span', { class: 'chip chip-low' }, 'Sin existencia') : h('span', { class: 'small muted' }, label),
        ),
        h(
          'div',
          { class: `meter${stock <= 0 ? ' is-red' : ''}`, role: 'img', 'aria-label': stock <= 0 ? 'Sin existencia' : label },
          h('i', { style: `width:${pct}%` }),
        ),
      );
    }),
  );
}

function debtors() {
  const rows = customers
    .map((c) => ({ c, balance: customerBalance(c.id) }))
    .filter((r) => r.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  if (!rows.length) return h('p', { class: 'dash-empty' }, 'Ningún cliente tiene saldo.');
  return h(
    'div',
    {},
    rows.map(({ c, balance }) => {
      const used = c.limit > 0 ? balance / c.limit : 1;
      const tone = used >= 1 ? ' is-red' : used <= 0.5 ? ' is-ok' : '';
      const left = c.limit - balance;
      return h(
        'div',
        { class: 'rowitem' },
        h(
          'div',
          { class: 'top' },
          h('a', { class: 'nm', href: `#/cliente/${c.id}` }, c.name),
          h('span', { class: 'num strong' }, `${money(balance)} `, h('span', { class: 'small muted' }, `de ${money(c.limit)}`)),
        ),
        h(
          'div',
          { class: `meter${tone}`, role: 'img', 'aria-label': `Usa ${Math.round(used * 100)} % del límite de crédito` },
          h('i', { style: `width:${Math.min(100, Math.round(used * 100))}%` }),
        ),
        left >= 0
          ? h('span', { class: 'small muted' }, `Disponible ${money(left)}`)
          : h('span', { class: 'small' }, h('span', { class: 'chip chip-expired' }, 'Pasa el límite'), ` por ${money(-left)}`),
      );
    }),
  );
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Ventas netas de los últimos tres días: solo ventas activas, ya sin devoluciones.
function salesByDay() {
  const days = [inDays(-2), inDays(-1), TODAY];
  const values = days.map((d) =>
    sales.filter((s) => s.status === 'activa' && s.at.startsWith(d)).reduce((sum, s) => sum + saleTotal(s) - returnedAmount(s), 0),
  );
  const top = Math.max(100000, Math.ceil(Math.max(...values) / 100000) * 100000);
  const whole = (cents) => money(cents).replace(/\.00$/, '');
  const label = (d, i) => (i === days.length - 1 ? 'Hoy' : `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`);
  const summary = days.map((d, i) => `${label(d, i)} ${money(values[i])}`).join('; ');
  return h(
    'div',
    { class: 'dash-chart', role: 'img', 'aria-label': `Ventas netas: ${summary}` },
    h('div', { class: 'y', 'aria-hidden': 'true' }, h('span', {}, whole(top)), h('span', {}, whole(top / 2)), h('span', {}, whole(0))),
    h(
      'div',
      { class: 'cols', style: `--cols:${days.length}` },
      days.map((d, i) =>
        h(
          'div',
          {},
          h('div', { class: 'track' }, h('div', { class: 'bar', style: `height:${Math.round((values[i] / top) * 100)}%` })),
          h('span', { class: 'x' }, label(d, i), h('b', {}, money(values[i]))),
        ),
      ),
    ),
  );
}

export function renderHome(container) {
  const c = alertCounts();
  const day = daySummary();
  const lots = lotCounts();

  const alertsPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'alerts-title' },
    panelHead(
      'alerts-title',
      'expired',
      'warn',
      'Requiere atención',
      h(
        'a',
        { class: 'btn btn-small', href: '#/inventario', onclick: () => Object.assign(listState('inventario'), { status: 'all', page: 1 }) },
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
  );

  const recentPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'recent-title' },
    panelHead('recent-title', 'receipt', null, 'Ventas recientes', h('a', { class: 'btn btn-small', href: '#/ventas' }, 'Ver todas')),
    recentSales(),
  );

  const debtPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'debt-title' },
    panelHead(
      'debt-title',
      'customers',
      null,
      'Clientes con saldo',
      h('a', { class: 'btn btn-small', href: '#/clientes' }, 'Ver clientes'),
    ),
    debtors(),
  );

  const lotsPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'lots-title' },
    panelHead('lots-title', 'expiring', null, 'Estado de los lotes'),
    lotGauge(lots),
    h(
      'ul',
      { class: 'legend' },
      legendRow('var(--st-expired)', 'Vencido', lots.expired),
      legendRow('var(--st-red)', `Vence en ${settings.redDays} días o menos`, lots.red),
      legendRow('var(--st-yellow)', `Vence en ${settings.redDays + 1} a ${settings.yellowDays} días`, lots.yellow),
      legendRow('var(--st-ok)', 'Vigente', lots.green),
    ),
    h('p', { class: 'small muted dash-note' }, 'Solo lotes con existencia y fecha de vencimiento.'),
  );

  const lowPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'low-title' },
    panelHead('low-title', 'low', 'warn', 'Por acabarse'),
    lowStock(),
    h('p', { class: 'small muted dash-note' }, 'La barra compara la existencia con la cantidad mínima de la sucursal.'),
  );

  const daysPanel = h(
    'section',
    { class: 'panel', 'aria-labelledby': 'days-title' },
    panelHead('days-title', 'reports', null, 'Ventas por día'),
    salesByDay(),
    h('p', { class: 'small muted dash-note' }, 'Ventas activas, sin anuladas ni devoluciones.'),
  );

  container.replaceChildren(
    pageHead('Inicio', `Hoy ${TODAY} · Lo del día y lo que requiere atención`),
    h(
      'section',
      { 'aria-label': 'Hoy en la sucursal' },
      h(
        'ul',
        { class: 'dash-top' },
        statTile({
          href: '#/ventas',
          label: 'Vendido hoy',
          iconName: 'sell',
          hero: true,
          value: bigMoney(day.sold),
          note: `${plural(day.count, 'venta', 'ventas')}. El monto ya resta anuladas y devoluciones.`,
        }),
        cashTile(),
        statTile({
          href: '#/clientes',
          label: 'Por cobrar a clientes',
          iconName: 'customers',
          value: bigMoney(day.receivable),
          note: `${plural(day.debtors, 'cliente', 'clientes')} con saldo.`,
        }),
        h(
          'li',
          {},
          h(
            'a',
            { class: 'add-tile', href: '#/entrada' },
            h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon('entry')),
            'Registrar mercadería',
            h('small', {}, 'Suma al inventario con su lote y su costo'),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'dash-cols' },
      h('div', { class: 'dash-col dash-col-w' }, alertsPanel, recentPanel, debtPanel),
      h('div', { class: 'dash-col dash-col-n' }, lotsPanel, lowPanel, daysPanel),
    ),
  );
}
