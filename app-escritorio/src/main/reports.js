// Los 11 reportes de la propuesta (2.8) calculados de las tablas, sin nada guardado aparte. Cada reporte es datos:
// resumen, secciones con columnas, filas y totales. La pantalla pide una página de cada sección; la descarga en PDF o
// Excel usa buildReport con todas las filas. Dinero en centavos y cantidades en milésimas (RD-26).
import { UserError } from './errors.js';
import { activeClosing, summarizeSession } from './cash.js';
import { NOT_VOIDED } from './sales.js';
import { getBranchSettings } from './settings.js';
import { pageInfo } from '../renderer/js/shared/pagination.js';
import { localDayEnd, localDayStart } from '../renderer/js/shared/dates.js';
import { addDays, fromIso, toIso } from '../renderer/js/shared/calendar.js';
import {
  DEFAULT_TIME_ZONE,
  NOT_SET,
  formatDate,
  formatQuantity,
  formatQuantityWithUnit,
  todayLocal,
} from '../renderer/js/shared/format.js';
import { CASH_STATES } from '../renderer/js/shared/cash.js';
import { MOVEMENT_LABELS } from '../renderer/js/shared/credit.js';
import {
  ADJUSTMENT_REASONS,
  EXPIRY_LABELS,
  LOW_LABEL,
  OUT_OF_STOCK_LABEL,
  daysBetween,
  expiryStatus,
} from '../renderer/js/shared/inventory.js';
import { METHOD_ORDER, PAYMENT_METHODS, SALE_STATUS_LABELS, lineGross } from '../renderer/js/shared/sales.js';
import { REPORT_MISSING, lotCost, reportOf, resolvePeriod } from '../renderer/js/shared/reports.js';

// Días que mira "Vendido en 30 días" del reporte Por acabarse, contando hoy.
const RECENT_DAYS = 30;
const KIND_LABELS = { product: 'Producto', service: 'Servicio' };
const CREDIT_LABEL = SALE_STATUS_LABELS.credit;

const col = (key, label, type = 'text', extra = {}) => ({ key, label, type, ...extra });
// Dato que va debajo del principal en la misma celda, con su nombre delante si lo lleva: así caben las cifras a 1024 px.
const note = (key, type = 'text', label = null, extra = {}) => ({ key, type, label, ...extra });
// Un código o una identidad partidos en dos renglones se leen mal.
const KEEP_WHOLE = { nowrap: true };
const nameCol = (label) => col('name', label, 'text', { notes: [note('code', 'text', null, KEEP_WHOLE)] });
const sum = (rows, key) => rows.reduce((total, r) => total + (r[key] ?? 0), 0);
const byName = (a, b) => (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : a.id - b.id);

// Instantes UTC entre los que caen los días locales del periodo (RD-36).
function instants(period) {
  return { start: localDayStart(period.from).toISOString(), end: localDayEnd(period.to).toISOString() };
}

// voidedApart: las filas anuladas se ven pero no cuentan en los totales. En Excel su monto va en la columna Anulado.
function section(key, title, columns, rows, { totals = null, empty, note = null, voidedApart = false } = {}) {
  return { key, title, columns, rows, totals, empty, note, voidedApart };
}

function itemsById(db) {
  const rows = db
    .prepare(
      `SELECT i.id, i.kind, i.code, i.name, i.name_key, i.active, c.name AS category, u.name AS unit
       FROM items i LEFT JOIN categories c ON c.id = i.category_id LEFT JOIN units u ON u.id = i.unit_id`,
    )
    .all();
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        kind: r.kind,
        code: r.code,
        name: r.name,
        nameKey: r.name_key,
        active: r.active === 1,
        category: r.category,
        unit: r.unit,
      },
    ]),
  );
}

// Lo vendido de cada producto o servicio en ventas no anuladas del periodo, y lo devuelto en el periodo con el costo del
// lote al que volvió cada unidad. Las devoluciones cuentan el día en que se hicieron, como en Caja e Inicio.
function itemTotals(db, range) {
  const totals = new Map();
  const entry = (itemId) => {
    if (!totals.has(itemId)) {
      totals.set(itemId, { itemId, soldQty: 0, soldCents: 0, costCents: 0, returnedQty: 0, refundCents: 0, returnedCostCents: 0 });
    }
    return totals.get(itemId);
  };
  const sold = db.prepare(
    `SELECT l.item_id, sum(l.base_qty_milli) AS qty, sum(l.net_cents) AS net, coalesce(sum(l.cost_cents), 0) AS cost
     FROM sale_lines l JOIN sales s ON s.id = l.sale_id
     WHERE s.created_at >= ? AND s.created_at < ? AND ${NOT_VOIDED} GROUP BY l.item_id`,
  );
  for (const r of sold.all(range.start, range.end))
    Object.assign(entry(r.item_id), { soldQty: r.qty, soldCents: r.net, costCents: r.cost });
  const returned = db.prepare(
    `SELECT l.item_id, sum(rl.base_qty_milli) AS qty, sum(rl.refund_cents) AS refund
     FROM sale_return_lines rl JOIN sale_returns r ON r.id = rl.return_id JOIN sale_lines l ON l.id = rl.sale_line_id
     WHERE r.created_at >= ? AND r.created_at < ? GROUP BY l.item_id`,
  );
  for (const r of returned.all(range.start, range.end)) Object.assign(entry(r.item_id), { returnedQty: r.qty, refundCents: r.refund });
  const moves = db.prepare(
    `SELECT o.item_id, m.qty_milli, lt.unit_cost_cents, lt.cost_factor_milli
     FROM sale_returns r JOIN sale_return_lines rl ON rl.return_id = r.id
       JOIN inventory_operations o ON o.kind = 'return' AND o.reference_id = rl.id
       JOIN inventory_movements m ON m.operation_id = o.id JOIN lots lt ON lt.id = m.lot_id
     WHERE r.created_at >= ? AND r.created_at < ?`,
  );
  for (const m of moves.all(range.start, range.end)) {
    entry(m.item_id).returnedCostCents += lotCost(m.qty_milli, m.unit_cost_cents, m.cost_factor_milli);
  }
  const items = itemsById(db);
  return [...totals.values()].map((t) => ({ ...t, item: items.get(t.itemId) })).sort((a, b) => byName(a.item, b.item));
}

// Existencia y valor al costo de cada producto, sumando lote por lote (RD-28).
function productStock(db) {
  const rows = db
    .prepare(
      `SELECT l.item_id, l.unit_cost_cents, l.cost_factor_milli, sum(m.qty_milli) AS stock
       FROM lots l JOIN inventory_movements m ON m.lot_id = l.id GROUP BY l.id`,
    )
    .all();
  const stock = new Map();
  for (const r of rows) {
    const s = stock.get(r.item_id) ?? { stockMilli: 0, valueCents: 0 };
    s.stockMilli += r.stock;
    s.valueCents += lotCost(r.stock, r.unit_cost_cents, r.cost_factor_milli);
    stock.set(r.item_id, s);
  }
  return stock;
}

function products(db) {
  const stock = productStock(db);
  return [...itemsById(db).values()]
    .filter((i) => i.kind === 'product')
    .map((i) => ({ ...i, ...(stock.get(i.id) ?? { stockMilli: 0, valueCents: 0 }) }))
    .sort(byName);
}

// Lo anulado en las cajas del periodo de ventas y abonos de otra caja, por método. La parte a crédito de una venta va
// aparte: no salió de la gaveta, pero la venta entera deja de contar.
function earlierVoids(db, period) {
  const where = 'cs.business_date BETWEEN ? AND ?';
  const sales = db
    .prepare(
      `SELECT coalesce(sum(s.total_cents), 0) AS total, coalesce(sum(sc.credit_cents), 0) AS credit
       FROM sale_voids v JOIN cash_sessions cs ON cs.id = v.cash_session_id JOIN sales s ON s.id = v.sale_id
         LEFT JOIN sale_credits sc ON sc.sale_id = s.id
       WHERE ${where} AND s.cash_session_id IS NOT v.cash_session_id`,
    )
    .get(period.from, period.to);
  const salesByMethod = db
    .prepare(
      `SELECT p.method, sum(p.amount_cents) AS amount
       FROM sale_voids v JOIN cash_sessions cs ON cs.id = v.cash_session_id JOIN sales s ON s.id = v.sale_id
         JOIN sale_payments p ON p.sale_id = s.id
       WHERE ${where} AND s.cash_session_id IS NOT v.cash_session_id GROUP BY p.method`,
    )
    .all(period.from, period.to);
  const paymentsByMethod = db
    .prepare(
      `SELECT m.method, sum(m.amount_cents) AS amount
       FROM credit_payment_voids v JOIN cash_sessions cs ON cs.id = v.cash_session_id JOIN credit_payments p ON p.id = v.payment_id
         JOIN credit_payment_methods m ON m.payment_id = p.id
       WHERE ${where} AND p.cash_session_id IS NOT v.cash_session_id GROUP BY m.method`,
    )
    .all(period.from, period.to);
  const byMethod = (rows) => Object.fromEntries(METHOD_ORDER.map((m) => [m, rows.find((r) => r.method === m)?.amount ?? 0]));
  return {
    salesCents: sales.total,
    salesCreditCents: sales.credit,
    salesByMethod: byMethod(salesByMethod),
    paymentsByMethod: byMethod(paymentsByMethod),
  };
}

function cashReport(db, period, at) {
  const today = todayLocal(DEFAULT_TIME_ZONE, at);
  const reopenings = db.prepare(
    'SELECT count(*) FROM cash_reopenings r JOIN cash_closings c ON c.id = r.closing_id WHERE c.session_id = ?',
  );
  const sessions = db
    .prepare('SELECT * FROM cash_sessions WHERE business_date BETWEEN ? AND ? ORDER BY business_date')
    .all(period.from, period.to);
  const methods = Object.fromEntries(METHOD_ORDER.map((m) => [m, { sales: 0, payments: 0 }]));
  let creditSales = 0;
  let voidedSales = 0;
  const rows = sessions.map((s) => {
    const closing = activeClosing(db, s.id);
    const summary = closing ? JSON.parse(closing.summary) : summarizeSession(db, s);
    for (const m of METHOD_ORDER) {
      methods[m].sales += summary.sales.byMethod[m];
      methods[m].payments += summary.creditPayments.byMethod[m];
    }
    creditSales += summary.sales.creditCents;
    voidedSales += summary.voidedSales.totalCents;
    const reopened = reopenings.pluck().get(s.id);
    const state = closing ? 'closed' : s.business_date === today ? 'open' : 'stale';
    return {
      date: s.business_date,
      state: `${CASH_STATES[state]}${reopened ? ` (${reopened === 1 ? '1 reapertura' : `${reopened} reaperturas`})` : ''}`,
      salesCents: summary.sales.totalCents,
      paymentsCents: summary.creditPayments.totalCents,
      returnsCents: summary.returns.totalCents,
      withdrawalsCents: summary.withdrawals.totalCents,
      expectedCents: summary.expectedCashCents,
      countedCents: closing ? closing.counted_cash_cents : null,
      differenceCents: closing ? closing.counted_cash_cents - closing.expected_cash_cents : null,
    };
  });
  const closed = rows.filter((r) => r.differenceCents !== null);
  const earlier = earlierVoids(db, period);
  const methodRow = (method, sales, payments, earlierSales, earlierPayments) => ({
    method,
    salesCents: sales,
    paymentsCents: payments,
    earlierSalesCents: earlierSales,
    earlierPaymentsCents: earlierPayments,
    totalCents: sales + (payments ?? 0) - earlierSales - (earlierPayments ?? 0),
  });
  const methodRows = [
    ...METHOD_ORDER.map((m) =>
      methodRow(PAYMENT_METHODS[m], methods[m].sales, methods[m].payments, earlier.salesByMethod[m], earlier.paymentsByMethod[m]),
    ),
    methodRow(CREDIT_LABEL, creditSales, null, earlier.salesCreditCents, null),
  ];
  const earlierPayments = sum(methodRows, 'earlierPaymentsCents');
  const shortages = closed.filter((r) => r.differenceCents < 0);
  const surpluses = closed.filter((r) => r.differenceCents > 0);
  const noClosings = { empty: 'Sin cierres' };
  return {
    summary: [
      { label: 'Cajas', value: rows.length, type: 'count' },
      { label: 'Ventas', value: sum(rows, 'salesCents'), type: 'money' },
      { label: 'Abonos', value: sum(rows, 'paymentsCents'), type: 'money' },
      { label: 'Devoluciones', value: sum(rows, 'returnsCents'), type: 'money' },
      { label: 'Salidas para gastos', value: sum(rows, 'withdrawalsCents'), type: 'money' },
      {
        label: `Faltantes (${shortages.length})`,
        value: closed.length ? Math.abs(sum(shortages, 'differenceCents')) : null,
        type: 'money',
        ...noClosings,
      },
      {
        label: `Sobrantes (${surpluses.length})`,
        value: closed.length ? sum(surpluses, 'differenceCents') : null,
        type: 'money',
        ...noClosings,
      },
      { label: 'Ventas anuladas en la misma caja, que no cuentan', value: voidedSales, type: 'money' },
      { label: 'Ventas anuladas de otros días', value: earlier.salesCents, type: 'money' },
      ...(earlierPayments ? [{ label: 'Abonos anulados de otros días', value: earlierPayments, type: 'money' }] : []),
    ],
    sections: [
      section(
        'sessions',
        'Cajas',
        [
          col('date', 'Día', 'date', { notes: [note('state')] }),
          col('expectedCents', 'Esperado', 'money', {
            notes: [note('returnsCents', 'money', 'Devoluciones'), note('withdrawalsCents', 'money', 'Salidas')],
          }),
          col('countedCents', 'Contado', 'money', { notes: [note('differenceCents', 'difference')] }),
          col('salesCents', 'Ventas', 'money'),
          col('paymentsCents', 'Abonos', 'money'),
        ],
        rows,
        {
          totals: {
            label: 'Total',
            values: { salesCents: sum(rows, 'salesCents'), paymentsCents: sum(rows, 'paymentsCents') },
          },
          empty: 'No hay cajas en este periodo. Elegir otro periodo.',
          note: 'Debajo del día va el estado de la caja; debajo de lo esperado, las devoluciones y las salidas para gastos de esa caja, y debajo de lo contado, si cuadró, sobró o faltó. Los totales de devoluciones y salidas están en el resumen. Una caja abierta muestra lo calculado hasta ahora; una cerrada, lo que quedó guardado en su cierre. Las ventas anuladas en la misma caja no cuentan.',
        },
      ),
      section(
        'methods',
        'Por método de pago',
        [
          col('method', 'Método'),
          col('salesCents', 'Ventas', 'money'),
          col('paymentsCents', 'Abonos', 'money'),
          col('earlierSalesCents', 'Ventas anuladas de otros días', 'money'),
          // Sin abonos anulados de otros días la columna no se muestra, para que el resto quepa a 1024 px.
          ...(earlierPayments ? [col('earlierPaymentsCents', 'Abonos anulados de otros días', 'money')] : []),
          col('totalCents', 'Total', 'money'),
        ],
        rows.length ? methodRows : [],
        {
          totals: rows.length
            ? {
                label: 'Total',
                values: {
                  salesCents: sum(methodRows, 'salesCents'),
                  paymentsCents: sum(methodRows, 'paymentsCents'),
                  earlierSalesCents: sum(methodRows, 'earlierSalesCents'),
                  earlierPaymentsCents: earlierPayments,
                  totalCents: sum(methodRows, 'totalCents'),
                },
              }
            : null,
          empty: 'No hay cajas en este periodo.',
          note: 'Ventas suma lo cobrado por cada método y lo que quedó A crédito: su total es el de Ventas de arriba. Las anulaciones de otros días son las que se hicieron en estas cajas, de ventas y abonos de una caja anterior. Total es Ventas más Abonos, menos lo anulado de otros días.',
        },
      ),
    ],
  };
}

function voidedSalesIn(db, range) {
  return db
    .prepare(
      `SELECT s.code, s.created_at, s.total_cents, u.full_name AS user_name, v.created_at AS voided_at, v.reason,
         vu.full_name AS voided_by
       FROM sales s JOIN sale_voids v ON v.sale_id = s.id JOIN users u ON u.id = s.user_id JOIN users vu ON vu.id = v.user_id
       WHERE s.created_at >= ? AND s.created_at < ? ORDER BY s.created_at, s.number`,
    )
    .all(range.start, range.end)
    .map((r) => ({
      code: r.code,
      createdAt: r.created_at,
      userName: r.user_name,
      totalCents: r.total_cents,
      voidedAt: r.voided_at,
      reason: r.reason,
      voidedBy: r.voided_by,
    }));
}

function salesReport(db, period) {
  const range = instants(period);
  const totals = itemTotals(db, range).filter((t) => t.soldQty > 0 || t.returnedQty > 0);
  const row = (t) => ({
    code: t.item.code,
    name: t.item.name,
    unit: t.item.unit,
    qtyMilli: t.soldQty,
    soldCents: t.soldCents,
    refundCents: t.refundCents,
    netCents: t.soldCents - t.refundCents,
  });
  const productRows = totals.filter((t) => t.item.kind === 'product').map(row);
  const serviceRows = totals.filter((t) => t.item.kind === 'service' && t.soldQty > 0).map(row);
  const voided = voidedSalesIn(db, range);
  const sales = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(total_cents), 0) AS total FROM sales s WHERE created_at >= ? AND created_at < ? AND ${NOT_VOIDED}`,
    )
    .get(range.start, range.end);
  const refunds = sum(totals, 'refundCents');
  const productTotals = {
    soldCents: sum(productRows, 'soldCents'),
    refundCents: sum(productRows, 'refundCents'),
    netCents: sum(productRows, 'netCents'),
  };
  return {
    summary: [
      { label: 'Ventas', value: sales.count, type: 'count' },
      { label: 'Productos', value: productTotals.soldCents, type: 'money' },
      { label: 'Servicios', value: sum(serviceRows, 'soldCents'), type: 'money' },
      { label: 'Total vendido', value: sales.total, type: 'money' },
      { label: 'Devoluciones', value: refunds, type: 'money' },
      { label: 'Vendido menos devoluciones', value: sales.total - refunds, type: 'money' },
      { label: `Ventas anuladas (${voided.length}), que no cuentan`, value: sum(voided, 'totalCents'), type: 'money' },
    ],
    sections: [
      section(
        'products',
        'Productos',
        [
          col('name', 'Producto', 'text', {
            notes: [note('code', 'text', null, KEEP_WHOLE), note('qtyMilli', 'quantity', 'Cantidad', { unitKey: 'unit' })],
          }),
          col('soldCents', 'Vendido', 'money'),
          col('refundCents', 'Devuelto', 'money'),
          col('netCents', 'Neto', 'money'),
        ],
        productRows,
        {
          totals: { label: 'Total', values: productTotals },
          empty: 'No se vendieron productos en este periodo.',
          note: 'Debajo de cada producto van su código y la cantidad vendida. Vendido ya resta los descuentos. Devuelto cuenta el día en que se hizo la devolución, aunque la venta sea de otro día.',
        },
      ),
      section(
        'services',
        'Servicios',
        [nameCol('Servicio'), col('qtyMilli', 'Cantidad', 'quantity'), col('soldCents', 'Vendido', 'money')],
        serviceRows,
        {
          totals: { label: 'Total', values: { soldCents: sum(serviceRows, 'soldCents') } },
          empty: 'No se vendieron servicios en este periodo.',
        },
      ),
      section(
        'voided',
        'Ventas anuladas',
        [
          col('code', 'Venta', 'text', { notes: [note('createdAt', 'datetime'), note('userName', 'text', 'Atendió')] }),
          col('totalCents', 'Total', 'money'),
          col('voidedAt', 'Anulada', 'datetime', { notes: [note('voidedBy', 'text', 'Anuló')] }),
          col('reason', 'Motivo'),
        ],
        voided.map((v) => ({ ...v, voided: true })),
        {
          totals: voided.length ? { label: 'Total anulado', values: { totalCents: sum(voided, 'totalCents') } } : null,
          empty: 'Ninguna venta de este periodo está anulada.',
          note: 'Son ventas del periodo que se anularon después. No cuentan en los totales de arriba.',
        },
      ),
    ],
  };
}

function profitReport(db, period) {
  const totals = itemTotals(db, instants(period));
  const productRows = totals
    .filter((t) => t.item.kind === 'product' && (t.soldQty > 0 || t.returnedQty > 0))
    .map((t) => {
      const sold = t.soldCents - t.refundCents;
      const cost = t.costCents - t.returnedCostCents;
      return {
        code: t.item.code,
        name: t.item.name,
        unit: t.item.unit,
        qtyMilli: t.soldQty - t.returnedQty,
        soldCents: sold,
        costCents: cost,
        profitCents: sold - cost,
      };
    });
  const serviceRows = totals
    .filter((t) => t.item.kind === 'service' && t.soldQty > 0)
    .map((t) => ({ code: t.item.code, name: t.item.name, qtyMilli: t.soldQty, soldCents: t.soldCents }));
  const p = {
    soldCents: sum(productRows, 'soldCents'),
    costCents: sum(productRows, 'costCents'),
    profitCents: sum(productRows, 'profitCents'),
  };
  const services = sum(serviceRows, 'soldCents');
  return {
    summary: [
      { label: 'Vendido en productos', value: p.soldCents, type: 'money' },
      { label: 'Costo de los productos', value: p.costCents, type: 'money' },
      { label: 'Ganancia en productos', value: p.profitCents, type: 'money' },
      { label: 'Servicios, sin costo', value: services, type: 'money' },
      { label: 'Ganancia en productos más servicios', value: p.profitCents + services, type: 'money' },
    ],
    sections: [
      section(
        'products',
        'Productos',
        [
          col('name', 'Producto', 'text', {
            notes: [note('code', 'text', null, KEEP_WHOLE), note('qtyMilli', 'quantity', 'Cantidad', { unitKey: 'unit' })],
          }),
          col('soldCents', 'Vendido', 'money'),
          col('costCents', 'Costo', 'money'),
          col('profitCents', 'Ganancia', 'money'),
        ],
        productRows,
        {
          totals: { label: 'Total', values: p },
          empty: 'No se vendieron productos en este periodo.',
          note: 'Debajo de cada producto van su código y la cantidad vendida menos la devuelta. El costo es el del lote del que salió cada unidad. Lo devuelto se resta el día de la devolución, con el costo del lote al que volvió. Las ventas anuladas no cuentan.',
        },
      ),
      section(
        'services',
        'Servicios',
        [nameCol('Servicio'), col('qtyMilli', 'Cantidad', 'quantity'), col('soldCents', 'Vendido', 'money')],
        serviceRows,
        {
          totals: { label: 'Total', values: { soldCents: services } },
          empty: 'No se vendieron servicios en este periodo.',
          note: 'Los servicios no tienen costo: lo cobrado va aparte.',
        },
      ),
    ],
  };
}

function receivablesReport(db, period) {
  const range = instants(period);
  const customers = new Map(
    db
      .prepare('SELECT id, name, name_key, identity FROM customers')
      .all()
      .map((c) => [
        c.id,
        { id: c.id, name: c.name, nameKey: c.name_key, identity: c.identity, opening: 0, credit: 0, payments: 0, reductions: 0 },
      ]),
  );
  // Saldo al inicio: el de hoy menos lo que se movió desde el inicio. Sumar todo lo anterior recorrería años de ventas.
  for (const r of db.prepare('SELECT customer_id, sum(amount_cents) AS amount FROM customer_balance_moves GROUP BY customer_id').all()) {
    customers.get(r.customer_id).opening = r.amount;
  }
  for (const r of db
    .prepare('SELECT customer_id, sum(amount_cents) AS amount FROM customer_movements WHERE created_at >= ? GROUP BY customer_id')
    .all(range.start)) {
    customers.get(r.customer_id).opening -= r.amount;
  }
  const moves = db
    .prepare(
      `SELECT m.*, u.full_name AS user_name FROM customer_movements m JOIN users u ON u.id = m.user_id
       WHERE m.created_at >= ? AND m.created_at < ? ORDER BY m.created_at, m.rank, m.id`,
    )
    .all(range.start, range.end);
  const moved = new Set();
  for (const m of moves) {
    const c = customers.get(m.customer_id);
    moved.add(c.id);
    if (m.kind === 'credit_sale') c.credit += m.amount_cents;
    else if (m.kind === 'payment' || m.kind === 'payment_void') c.payments -= m.amount_cents;
    else c.reductions -= m.amount_cents;
  }
  const rows = [...customers.values()]
    .map((c) => ({ ...c, closing: c.opening + c.credit - c.payments - c.reductions }))
    .filter((c) => c.opening !== 0 || c.closing !== 0 || moved.has(c.id))
    .sort(byName)
    .map((c) => ({
      name: c.name,
      identity: c.identity,
      openingCents: c.opening,
      creditCents: c.credit,
      paymentsCents: c.payments,
      reductionsCents: c.reductions,
      closingCents: c.closing,
    }));
  const names = new Map([...customers.values()].map((c) => [c.id, c.name]));
  const owed = rows.filter((r) => r.closingCents > 0);
  const inFavor = rows.filter((r) => r.closingCents < 0);
  return {
    summary: [
      { label: 'Clientes', value: rows.length, type: 'count' },
      { label: 'Saldo al inicio', value: sum(rows, 'openingCents'), type: 'balance' },
      { label: 'Compras a crédito', value: sum(rows, 'creditCents'), type: 'money' },
      { label: 'Abonos', value: sum(rows, 'paymentsCents'), type: 'money' },
      { label: 'Devoluciones y anulaciones', value: sum(rows, 'reductionsCents'), type: 'money' },
      { label: 'Por cobrar al final', value: sum(owed, 'closingCents'), type: 'money' },
      ...(inFavor.length ? [{ label: 'A favor de clientes al final', value: sum(inFavor, 'closingCents'), type: 'balance' }] : []),
    ],
    sections: [
      section(
        'customers',
        'Saldo de cada cliente',
        [
          col('name', 'Cliente', 'text', { notes: [note('identity', 'text', null, KEEP_WHOLE)] }),
          col('closingCents', 'Saldo al final', 'balance'),
          col('openingCents', 'Saldo al inicio', 'balance'),
          col('creditCents', 'Compras a crédito', 'money'),
          col('paymentsCents', 'Abonos', 'money'),
          col('reductionsCents', 'Devoluciones y anulaciones', 'money'),
        ],
        rows,
        {
          totals: {
            label: 'Total',
            values: {
              openingCents: sum(rows, 'openingCents'),
              creditCents: sum(rows, 'creditCents'),
              paymentsCents: sum(rows, 'paymentsCents'),
              reductionsCents: sum(rows, 'reductionsCents'),
              closingCents: sum(rows, 'closingCents'),
            },
          },
          empty: 'Ningún cliente debía ni tuvo movimientos en este periodo.',
          note: 'Debajo del cliente va su identidad. Saldo al final es el saldo al inicio, más las compras a crédito, menos los abonos y menos las devoluciones y anulaciones. Abonos ya resta los abonos anulados.',
        },
      ),
      section(
        'movements',
        'Movimientos del periodo',
        [
          col('createdAt', 'Fecha y hora', 'datetime', { notes: [note('userName', 'text', 'Registró')] }),
          col('customer', 'Cliente'),
          col('movement', 'Movimiento', 'text', { notes: [note('code', 'text', null, KEEP_WHOLE)] }),
          col('amountCents', 'Cambio en el saldo', 'signedMoney'),
          col('note', 'Motivo'),
        ],
        moves.map((m) => ({
          createdAt: m.created_at,
          customer: names.get(m.customer_id),
          movement: MOVEMENT_LABELS[m.kind],
          code: m.code,
          amountCents: m.amount_cents,
          userName: m.user_name,
          note: m.note,
        })),
        { empty: 'No hubo compras a crédito, abonos, devoluciones ni anulaciones en este periodo.' },
      ),
    ],
  };
}

function inventoryReport(db) {
  const rows = products(db)
    .filter((p) => p.active || p.stockMilli !== 0)
    .map((p) => ({
      code: p.code,
      name: p.name,
      category: p.category,
      unit: p.unit,
      stockMilli: p.stockMilli,
      valueCents: p.valueCents,
      status: p.active ? (p.stockMilli <= 0 ? OUT_OF_STOCK_LABEL : '') : 'Desactivado',
    }));
  return {
    summary: [
      { label: 'Productos', value: rows.length, type: 'count' },
      { label: 'Valor de la mercadería', value: sum(rows, 'valueCents'), type: 'money' },
      { label: 'Agotados', value: rows.filter((r) => r.stockMilli <= 0).length, type: 'count' },
    ],
    sections: [
      section(
        'products',
        'Existencias',
        [
          nameCol('Producto'),
          col('category', 'Categoría'),
          col('stockMilli', 'Existencia', 'quantity', { unitKey: 'unit' }),
          col('valueCents', 'Valor', 'money'),
          col('status', 'Estado'),
        ],
        rows,
        {
          totals: { label: 'Total', values: { valueCents: sum(rows, 'valueCents') } },
          empty: 'Todavía no hay productos. Se crean en Productos.',
          note: 'El valor es la existencia de cada lote por el costo con que entró. Un producto desactivado aparece si todavía tiene existencia.',
        },
      ),
    ],
  };
}

function expiryReport(db, at) {
  const s = getBranchSettings(db);
  const ctx = { today: todayLocal(DEFAULT_TIME_ZONE, at), warningDays: s.expiryWarningDays, urgentDays: s.expiryUrgentDays };
  const items = itemsById(db);
  const rows = db
    .prepare(
      `SELECT l.item_id, l.expires_on, l.unit_cost_cents, l.cost_factor_milli, sum(m.qty_milli) AS stock
       FROM lots l JOIN inventory_movements m ON m.lot_id = l.id
       WHERE l.expires_on IS NOT NULL GROUP BY l.id HAVING stock > 0 ORDER BY l.expires_on, l.id`,
    )
    .all()
    .map((l) => ({ ...l, status: expiryStatus(l.expires_on, ctx.today, ctx) }))
    .filter((l) => l.status !== 'ok')
    .map((l) => {
      const item = items.get(l.item_id);
      return {
        name: item.name,
        unit: item.unit,
        expiresOn: l.expires_on,
        daysLeft: daysBetween(ctx.today, l.expires_on),
        status: EXPIRY_LABELS[l.status],
        statusKey: l.status,
        stockMilli: l.stock,
        valueCents: lotCost(l.stock, l.unit_cost_cents, l.cost_factor_milli),
      };
    });
  const valueOf = (status) =>
    sum(
      rows.filter((r) => r.statusKey === status),
      'valueCents',
    );
  return {
    summary: [
      { label: 'Lotes', value: rows.length, type: 'count' },
      { label: 'Vencido', value: valueOf('expired'), type: 'money' },
      { label: `Vence en ${ctx.urgentDays} días o menos`, value: valueOf('red'), type: 'money' },
      { label: `Vence en ${ctx.urgentDays + 1} a ${ctx.warningDays} días`, value: valueOf('yellow'), type: 'money' },
    ],
    sections: [
      section(
        'lots',
        'Lotes',
        [
          col('name', 'Producto'),
          col('expiresOn', 'Vence', 'date'),
          col('daysLeft', 'Plazo', 'daysLeft'),
          col('status', 'Estado'),
          col('stockMilli', 'Existencia', 'quantity', { unitKey: 'unit' }),
          col('valueCents', 'Valor', 'money'),
        ],
        rows.map(({ statusKey: _statusKey, ...r }) => r),
        {
          totals: { label: 'Total', values: { valueCents: sum(rows, 'valueCents') } },
          empty: `Ningún lote está vencido ni vence en los próximos ${ctx.warningDays} días.`,
          note: `Según los días de alerta de Configuración: rojo a ${ctx.urgentDays} días y amarillo a ${ctx.warningDays}. El valor es la existencia del lote por el costo con que entró.`,
        },
      ),
    ],
  };
}

// Lo vendido de cada producto en ventas no anuladas desde el inicio del día local first hasta ahora.
function recentSales(db, first) {
  const rows = db
    .prepare(
      // CROSS JOIN fija el orden: primero las ventas desde first por su índice de fecha, y no todas las líneas.
      `SELECT l.item_id, sum(l.base_qty_milli) AS qty FROM sales s CROSS JOIN sale_lines l ON l.sale_id = s.id
       WHERE s.created_at >= ? AND ${NOT_VOIDED} GROUP BY l.item_id`,
    )
    .all(localDayStart(first).toISOString());
  return new Map(rows.map((r) => [r.item_id, r.qty]));
}

function lowStockReport(db, at) {
  const min = getBranchSettings(db).minQuantityMilli;
  const today = todayLocal(DEFAULT_TIME_ZONE, at);
  const recent = recentSales(db, toIso(addDays(fromIso(today), 1 - RECENT_DAYS)));
  const rows = products(db)
    .filter((p) => p.active && (p.stockMilli <= 0 || (min !== null && p.stockMilli <= min)))
    .sort((a, b) => Math.max(a.stockMilli, 0) - Math.max(b.stockMilli, 0) || byName(a, b))
    .map((p) => ({
      code: p.code,
      name: p.name,
      category: p.category,
      unit: p.unit,
      stockMilli: p.stockMilli,
      status: p.stockMilli <= 0 ? OUT_OF_STOCK_LABEL : LOW_LABEL,
      recentMilli: recent.get(p.id) ?? 0,
    }));
  const out = rows.filter((r) => r.stockMilli <= 0).length;
  return {
    summary: [
      { label: 'Agotados', value: out, type: 'count' },
      { label: 'Por acabarse', value: rows.length - out, type: 'count' },
      { label: 'Cantidad mínima', value: min === null ? NOT_SET : formatQuantity(min), type: 'text' },
    ],
    sections: [
      section(
        'products',
        'Productos para pedir',
        [
          nameCol('Producto'),
          col('stockMilli', 'Existencia', 'quantity', { unitKey: 'unit' }),
          col('status', 'Estado'),
          col('recentMilli', `Vendido en ${RECENT_DAYS} días`, 'quantity', { unitKey: 'unit' }),
          col('category', 'Categoría'),
        ],
        rows,
        {
          empty: 'Ningún producto activo está agotado ni tiene la cantidad mínima o menos.',
          note:
            min === null
              ? 'La cantidad mínima no está definida en Configuración: solo aparecen los agotados.'
              : `Aparecen los agotados y los que tienen ${formatQuantity(min)} o menos, cada uno en su unidad. Vendido en ${RECENT_DAYS} días cuenta hasta hoy, sin las ventas anuladas.`,
        },
      ),
    ],
  };
}

function bestSellersReport(db, period) {
  const range = instants(period);
  const sold = itemTotals(db, range)
    .filter((t) => t.soldQty > 0)
    .map((t) => ({ ...t, netCents: t.soldCents - t.refundCents }))
    .sort((a, b) => b.netCents - a.netCents || byName(a.item, b.item))
    .map((t, i) => ({
      rank: i + 1,
      code: t.item.code,
      name: t.item.name,
      kind: KIND_LABELS[t.item.kind],
      unit: t.item.unit,
      qtyMilli: t.soldQty - t.returnedQty,
      netCents: t.netCents,
    }));
  const soldIds = new Set(
    db
      .prepare(
        `SELECT DISTINCT l.item_id FROM sale_lines l JOIN sales s ON s.id = l.sale_id
         WHERE s.created_at >= ? AND s.created_at < ? AND ${NOT_VOIDED}`,
      )
      .pluck()
      .all(range.start, range.end),
  );
  const unsold = products(db).filter((p) => p.active && !soldIds.has(p.id));
  const lastSales = new Map(
    db
      .prepare(
        `SELECT l.item_id, max(s.created_at) AS last FROM sale_lines l JOIN sales s ON s.id = l.sale_id
         WHERE l.item_id IN (SELECT value FROM json_each(?)) AND s.created_at < ? AND ${NOT_VOIDED} GROUP BY l.item_id`,
      )
      .all(JSON.stringify(unsold.map((p) => p.id)), range.end)
      .map((r) => [r.item_id, r.last]),
  );
  const still = unsold.map((p) => ({
    code: p.code,
    name: p.name,
    category: p.category,
    unit: p.unit,
    stockMilli: p.stockMilli,
    valueCents: p.valueCents,
    lastSaleAt: lastSales.get(p.id) ?? null,
  }));
  return {
    summary: [
      { label: 'Productos y servicios vendidos', value: sold.length, type: 'count' },
      { label: 'Productos sin ventas', value: still.length, type: 'count' },
      { label: 'Valor de los productos sin ventas', value: sum(still, 'valueCents'), type: 'money' },
    ],
    sections: [
      section(
        'sold',
        'Más vendidos',
        [
          col('rank', 'Puesto', 'count'),
          col('name', 'Producto o servicio', 'text', { notes: [note('code', 'text', null, KEEP_WHOLE), note('kind')] }),
          col('qtyMilli', 'Cantidad', 'quantity', { unitKey: 'unit' }),
          col('netCents', 'Vendido', 'money'),
        ],
        sold,
        {
          empty: 'No hubo ventas en este periodo.',
          note: 'Ordenados por lo vendido, ya restados los descuentos y lo devuelto en el periodo. Las ventas anuladas no cuentan.',
        },
      ),
      section(
        'unsold',
        'Sin movimiento',
        [
          nameCol('Producto'),
          col('category', 'Categoría'),
          col('stockMilli', 'Existencia', 'quantity', { unitKey: 'unit' }),
          col('valueCents', 'Valor', 'money'),
          col('lastSaleAt', 'Última venta', 'date', { empty: 'Sin ventas' }),
        ],
        still,
        {
          totals: { label: 'Total', values: { valueCents: sum(still, 'valueCents') } },
          empty: 'Todos los productos activos se vendieron en este periodo.',
          note: 'Productos activos que no se vendieron en el periodo, con su existencia y su valor de hoy.',
        },
      ),
    ],
  };
}

function discountsReport(db, period) {
  const range = instants(period);
  const voidedFlag = (r) => (r.voided ? { voided: true, status: 'Anulada' } : { status: '' });
  // El descuento al total (on_total) va después de los de las líneas de su venta, en el orden de las líneas (ord).
  const discounts = db
    .prepare(
      `SELECT s.created_at AS created_at, s.code, s.number AS number, u.full_name AS user_name, 0 AS on_total, l.position AS ord,
         l.item_name AS target, l.discount_rate AS rate, l.discount_cents AS cents, v.id IS NOT NULL AS voided
       FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN users u ON u.id = s.user_id LEFT JOIN sale_voids v ON v.sale_id = s.id
       WHERE l.discount_cents > 0 AND s.created_at >= ? AND s.created_at < ?
       UNION ALL
       SELECT s.created_at, s.code, s.number, u.full_name, 1, NULL, 'Total de la venta', s.total_discount_rate, s.total_discount_cents,
         v.id IS NOT NULL
       FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN sale_voids v ON v.sale_id = s.id
       WHERE s.total_discount_cents > 0 AND s.created_at >= ? AND s.created_at < ?
       ORDER BY created_at, number, on_total, ord`,
    )
    .all(range.start, range.end, range.start, range.end)
    .map((r) => ({
      createdAt: r.created_at,
      code: r.code,
      userName: r.user_name,
      target: r.target,
      rate: r.rate,
      discountCents: r.cents,
      ...voidedFlag(r),
    }));
  const names = db.prepare(
    `SELECT rl.return_id, l.item_name, rl.qty_milli, l.unit_name FROM sale_return_lines rl JOIN sale_lines l ON l.id = rl.sale_line_id
     JOIN sale_returns r ON r.id = rl.return_id WHERE r.created_at >= ? AND r.created_at < ? ORDER BY l.position`,
  );
  const returned = new Map();
  for (const n of names.all(range.start, range.end)) {
    const list = returned.get(n.return_id) ?? [];
    list.push(`${n.item_name} (${formatQuantityWithUnit(n.qty_milli, n.unit_name)})`);
    returned.set(n.return_id, list);
  }
  const returns = db
    .prepare(
      `SELECT r.id, r.created_at, s.code, r.reason, r.refund_cents, u.full_name AS user_name, rc.credit_cents
       FROM sale_returns r JOIN sales s ON s.id = r.sale_id JOIN users u ON u.id = r.user_id
       LEFT JOIN sale_return_credits rc ON rc.return_id = r.id
       WHERE r.created_at >= ? AND r.created_at < ? ORDER BY r.created_at, r.rowid`,
    )
    .all(range.start, range.end)
    .map((r) => ({
      createdAt: r.created_at,
      code: r.code,
      products: returned.get(r.id).join(', '),
      reason: r.reason,
      userName: r.user_name,
      refundCents: r.refund_cents,
      creditCents: r.credit_cents,
    }));
  const prices = db
    .prepare(
      `SELECT s.created_at, s.code, u.full_name AS user_name, l.item_name, l.qty_milli, l.suggested_price_cents, l.unit_price_cents,
         l.gross_cents, v.id IS NOT NULL AS voided
       FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN users u ON u.id = s.user_id LEFT JOIN sale_voids v ON v.sale_id = s.id
       WHERE l.item_kind = 'service' AND l.suggested_price_cents IS NOT NULL AND l.unit_price_cents != l.suggested_price_cents
         AND s.created_at >= ? AND s.created_at < ?
       ORDER BY s.created_at, s.number, l.position`,
    )
    .all(range.start, range.end)
    .map((r) => ({
      createdAt: r.created_at,
      code: r.code,
      name: r.item_name,
      userName: r.user_name,
      qtyMilli: r.qty_milli,
      suggestedCents: r.suggested_price_cents,
      chargedCents: r.unit_price_cents,
      differenceCents: r.gross_cents - lineGross(r.suggested_price_cents, r.qty_milli),
      ...voidedFlag(r),
    }));
  const counted = (rows) => rows.filter((r) => !r.voided);
  return {
    summary: [
      { label: `Descuentos (${counted(discounts).length})`, value: sum(counted(discounts), 'discountCents'), type: 'money' },
      { label: `Devoluciones (${returns.length})`, value: sum(returns, 'refundCents'), type: 'money' },
      { label: `Servicios a otro precio (${counted(prices).length})`, value: sum(counted(prices), 'differenceCents'), type: 'signedMoney' },
    ],
    sections: [
      section(
        'discounts',
        'Descuentos',
        [
          col('code', 'Venta', 'text', { notes: [note('createdAt', 'datetime'), note('userName', 'text', 'Lo dio')] }),
          col('discountCents', 'Descuento', 'money', { notes: [note('rate', 'rate')] }),
          col('target', 'Aplicado a'),
          col('status', 'Estado'),
        ],
        discounts,
        {
          totals: { label: 'Total', values: { discountCents: sum(counted(discounts), 'discountCents') } },
          empty: 'No se dieron descuentos en este periodo.',
          note: 'Lo dio quien cobró la venta. Debajo del descuento va el porcentaje, si fue un porcentaje. Los descuentos de una venta anulada se ven pero no cuentan en el total.',
          voidedApart: true,
        },
      ),
      section(
        'returns',
        'Devoluciones',
        [
          col('code', 'Venta', 'text', { notes: [note('createdAt', 'datetime'), note('userName', 'text', 'Registró')] }),
          col('refundCents', 'Devuelto', 'money'),
          col('creditCents', 'Bajó deuda', 'money'),
          col('products', 'Productos'),
          col('reason', 'Motivo'),
        ],
        returns,
        {
          totals: { label: 'Total', values: { refundCents: sum(returns, 'refundCents'), creditCents: sum(returns, 'creditCents') } },
          empty: 'No hubo devoluciones en este periodo.',
          note: 'Bajó deuda es la parte de lo devuelto que bajó lo que el cliente debía de una venta a crédito; el resto se entregó en efectivo.',
        },
      ),
      section(
        'prices',
        'Servicios cobrados a otro precio',
        [
          col('code', 'Venta', 'text', { notes: [note('createdAt', 'datetime'), note('userName', 'text', 'Atendió')] }),
          col('name', 'Servicio', 'text', { notes: [note('qtyMilli', 'quantity', 'Cantidad')] }),
          col('suggestedCents', 'Sugerido', 'money'),
          col('chargedCents', 'Cobrado', 'money'),
          col('differenceCents', 'Diferencia', 'signedMoney'),
          col('status', 'Estado'),
        ],
        prices,
        {
          totals: { label: 'Total', values: { differenceCents: sum(counted(prices), 'differenceCents') } },
          empty: 'Ningún servicio se cobró a otro precio en este periodo.',
          note: 'Diferencia es lo cobrado menos el precio sugerido, por la cantidad. Las ventas anuladas no cuentan en el total.',
          voidedApart: true,
        },
      ),
    ],
  };
}

function withdrawalsReport(db, period) {
  const rows = db
    .prepare(
      `SELECT w.created_at, w.amount_cents, w.reason, cs.business_date, u.full_name AS user_name, v.reason AS void_reason
       FROM cash_withdrawals w JOIN cash_sessions cs ON cs.id = w.session_id JOIN users u ON u.id = w.user_id
       LEFT JOIN cash_withdrawal_voids v ON v.withdrawal_id = w.id
       WHERE cs.business_date BETWEEN ? AND ? ORDER BY cs.business_date, w.created_at, w.rowid`,
    )
    .all(period.from, period.to)
    .map((r) => ({
      date: r.business_date,
      time: r.created_at,
      reason: r.reason,
      userName: r.user_name,
      amountCents: r.amount_cents,
      ...(r.void_reason === null ? { status: '' } : { voided: true, status: `Anulada: ${r.void_reason}` }),
    }));
  const counted = rows.filter((r) => !r.voided);
  const voided = rows.filter((r) => r.voided);
  return {
    summary: [
      { label: 'Salidas', value: counted.length, type: 'count' },
      { label: 'Total de las salidas', value: sum(counted, 'amountCents'), type: 'money' },
      { label: `Anuladas (${voided.length}), que no cuentan`, value: sum(voided, 'amountCents'), type: 'money' },
    ],
    sections: [
      section(
        'withdrawals',
        'Salidas para gastos',
        [
          col('date', 'Día', 'date'),
          col('time', 'Hora', 'time'),
          col('reason', 'Motivo'),
          col('userName', 'Registró'),
          col('amountCents', 'Monto', 'money'),
          col('status', 'Estado'),
        ],
        rows,
        {
          totals: { label: 'Total', values: { amountCents: sum(counted, 'amountCents') } },
          empty: 'No hubo salidas para gastos en este periodo.',
          note: 'Día es el de la caja en que se registró la salida. Las anuladas se ven pero no cuentan en el total.',
          voidedApart: true,
        },
      ),
    ],
  };
}

function adjustmentsReport(db, period) {
  const range = instants(period);
  const values = new Map();
  const moves = db.prepare(
    `SELECT m.operation_id, m.qty_milli, l.unit_cost_cents, l.cost_factor_milli
     FROM inventory_movements m JOIN inventory_operations o ON o.id = m.operation_id JOIN lots l ON l.id = m.lot_id
     WHERE o.kind = 'adjustment' AND o.created_at >= ? AND o.created_at < ?`,
  );
  for (const m of moves.all(range.start, range.end)) {
    const v = values.get(m.operation_id) ?? { qty: 0, cents: 0 };
    v.qty += m.qty_milli;
    v.cents += lotCost(m.qty_milli, m.unit_cost_cents, m.cost_factor_milli);
    values.set(m.operation_id, v);
  }
  const rows = db
    .prepare(
      `SELECT o.id, o.created_at, o.reason, o.note, i.name, un.name AS unit, u.full_name AS user_name, v.note AS void_reason
       FROM inventory_operations o JOIN items i ON i.id = o.item_id JOIN units un ON un.id = i.unit_id JOIN users u ON u.id = o.user_id
       LEFT JOIN inventory_operations v ON v.voids_operation_id = o.id
       WHERE o.kind = 'adjustment' AND o.created_at >= ? AND o.created_at < ? ORDER BY o.created_at, o.rowid`,
    )
    .all(range.start, range.end)
    .map((r) => ({
      createdAt: r.created_at,
      name: r.name,
      reasonKey: r.reason,
      reason: ADJUSTMENT_REASONS[r.reason],
      unit: r.unit,
      qtyMilli: values.get(r.id).qty,
      valueCents: values.get(r.id).cents,
      userName: r.user_name,
      note: r.note,
      ...(r.void_reason === null ? { status: '' } : { voided: true, status: `Anulado: ${r.void_reason}` }),
    }));
  const counted = rows.filter((r) => !r.voided);
  const byReason = Object.entries(ADJUSTMENT_REASONS).map(([key, label]) => {
    const of = counted.filter((r) => r.reasonKey === key);
    return { reason: label, count: of.length, valueCents: sum(of, 'valueCents') };
  });
  const lost = counted.filter((r) => r.valueCents < 0);
  const found = counted.filter((r) => r.valueCents > 0);
  return {
    summary: [
      { label: 'Ajustes', value: counted.length, type: 'count' },
      { label: 'Rebajado del inventario', value: sum(lost, 'valueCents'), type: 'signedMoney' },
      { label: 'Sumado por conteo', value: sum(found, 'valueCents'), type: 'signedMoney' },
      { label: 'Resultado', value: sum(counted, 'valueCents'), type: 'signedMoney' },
      { label: 'Ajustes anulados, que no cuentan', value: rows.length - counted.length, type: 'count' },
    ],
    sections: [
      section(
        'adjustments',
        'Ajustes',
        [
          col('createdAt', 'Fecha y hora', 'datetime', { notes: [note('userName', 'text', 'Registró')] }),
          col('name', 'Producto'),
          col('reason', 'Motivo', 'text', { notes: [note('note', 'text', 'Nota')] }),
          col('qtyMilli', 'Cantidad', 'quantity', { unitKey: 'unit' }),
          col('valueCents', 'Valor', 'signedMoney'),
          col('status', 'Estado'),
        ],
        rows.map(({ reasonKey: _reasonKey, ...r }) => r),
        {
          totals: { label: 'Total', values: { valueCents: sum(counted, 'valueCents') } },
          empty: 'No hubo ajustes de inventario en este periodo.',
          note: 'El valor es la cantidad de cada lote por el costo con que entró: negativo si se rebajó y positivo si se sumó. Los anulados se ven pero no cuentan.',
          voidedApart: true,
        },
      ),
      section(
        'reasons',
        'Por motivo',
        [col('reason', 'Motivo'), col('count', 'Ajustes', 'count'), col('valueCents', 'Valor', 'signedMoney')],
        rows.length ? byReason : [],
        {
          totals: rows.length ? { label: 'Total', values: { count: counted.length, valueCents: sum(counted, 'valueCents') } } : null,
          empty: 'No hubo ajustes de inventario en este periodo.',
        },
      ),
    ],
  };
}

const BUILDERS = {
  'cierre-de-caja': cashReport,
  ventas: salesReport,
  ganancia: profitReport,
  'cuentas-por-cobrar': receivablesReport,
  inventario: inventoryReport,
  'por-vencer': (db, _period, at) => expiryReport(db, at),
  'por-acabarse': (db, _period, at) => lowStockReport(db, at),
  'mas-vendidos': bestSellersReport,
  'descuentos-y-devoluciones': discountsReport,
  'salidas-de-caja': withdrawalsReport,
  'perdidas-y-ajustes': adjustmentsReport,
};

// El reporte completo, con todas las filas. period: { from, to, label } en días locales, o null si no es por periodo.
export function buildReport(db, key, period, at = new Date()) {
  const def = reportOf(key);
  const built = BUILDERS[key](db, period, at);
  return {
    key,
    title: def.title,
    period: def.periodic ? { from: period.from, to: period.to, label: period.label } : null,
    asOf: def.periodic ? null : at.toISOString(),
    today: formatDate(at),
    ...built,
  };
}

// Una página de cada sección (RD-18): pages = { [clave de la sección]: { page, pageSize } }. Los totales son de todas
// las filas, no solo de la página.
export function pageReport(report, pages = {}) {
  return {
    ...report,
    sections: report.sections.map((s) => {
      const asked = pages && typeof pages === 'object' && Object.hasOwn(pages, s.key) ? pages[s.key] : {};
      const info = pageInfo({ total: s.rows.length, page: asked?.page, pageSize: asked?.pageSize });
      return {
        ...s,
        rows: s.rows.slice(info.offset, info.offset + info.pageSize),
        total: info.total,
        page: info.page,
        pageSize: info.pageSize,
      };
    }),
  };
}

// La clave y el periodo pedidos, revisados en la capa de datos (RD-32): { key, period }. at es el momento del pedido;
// no se piden días que todavía no pasaron en la sucursal.
export function reportRequest(args, at) {
  const def = args && typeof args.key === 'string' ? reportOf(args.key) : null;
  if (!def) throw new UserError(REPORT_MISSING);
  if (!def.periodic) return { key: def.key, period: null };
  const resolved = resolvePeriod(args.period, todayLocal(DEFAULT_TIME_ZONE, at));
  if (!resolved.ok) throw new UserError(resolved.message, { field: resolved.field });
  return { key: def.key, period: resolved };
}

export function getReport(db, args = {}, { now = () => new Date() } = {}) {
  const at = now();
  const { key, period } = reportRequest(args, at);
  return pageReport(buildReport(db, key, period, at), args.pages);
}
