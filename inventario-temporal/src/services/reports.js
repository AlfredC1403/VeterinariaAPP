// Reportes que comparan las sucursales activas. Cada sucursal tiene sus propios productos, así que
// se comparan totales y categorías (que son comunes a todas), nunca producto contra producto.
import { OUTPUT_REASONS, ValidationError, isIsoDate } from '../domain/validation.js';
import { centsFromDb } from '../../public/js/shared/money.js';
import { quantityToDb } from '../../public/js/shared/quantity.js';
import { listBranches } from './catalog.js';
import { alertConditions, stockCte } from './stock-sql.js';

const STOCK_FIELDS = ['products', 'withStock', 'withoutCost', 'withoutPrice', 'low', 'out', 'expired', 'red', 'yellow'];
const MONEY_FIELDS = ['costCents', 'saleCents'];

function emptyStock() {
  return Object.fromEntries([...STOCK_FIELDS, ...MONEY_FIELDS].map((key) => [key, 0]));
}

// withoutCost: productos con existencia y sin costo, que no suman al valor de la categoría.
function emptyCategoryCell() {
  return { products: 0, costCents: 0, withoutCost: 0 };
}

function addInto(target, source) {
  for (const key of Object.keys(target)) target[key] += source[key];
  return target;
}

// El valor de cada producto se redondea a centavos antes de sumar, igual que en una factura.
export async function inventoryReport(db, settings, today) {
  const branches = await listBranches(db);
  const alert = alertConditions({ lowMin: '$1', today: '$2', redDays: '$3', yellowDays: '$4' });
  const { rows } = await db.query(
    `${stockCte()}
     SELECT p.branch_id, p.category_id,
            count(*) AS products,
            count(*) FILTER (WHERE ps.stock > 0) AS with_stock,
            count(*) FILTER (WHERE ps.stock > 0 AND pp.cost_cents IS NULL) AS without_cost,
            count(*) FILTER (WHERE ps.stock > 0 AND pp.sale_price_cents IS NULL) AS without_price,
            count(*) FILTER (WHERE ${alert.low}) AS low,
            count(*) FILTER (WHERE ${alert.out}) AS out,
            count(*) FILTER (WHERE ${alert.expired}) AS expired,
            count(*) FILTER (WHERE ${alert.red}) AS red,
            count(*) FILTER (WHERE ${alert.yellow}) AS yellow,
            coalesce(sum(round(ps.stock * pp.cost_cents)) FILTER (WHERE ps.stock > 0), 0)::text AS cost_cents,
            coalesce(sum(round(ps.stock * pp.sale_price_cents)) FILTER (WHERE ps.stock > 0), 0)::text AS sale_cents
       FROM products p
       JOIN branches b ON b.id = p.branch_id AND b.active
       LEFT JOIN product_stock ps ON ps.product_id = p.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = p.branch_id
      WHERE p.active
      GROUP BY p.branch_id, p.category_id`,
    [quantityToDb(settings.lowStockMin), today, settings.expiryRedDays, settings.expiryYellowDays],
  );
  const categories = await db.query(
    `SELECT id, name FROM categories c
      WHERE c.active OR EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.active)
      ORDER BY lower(name)`,
  );

  const byBranch = Object.fromEntries(branches.map((b) => [b.id, emptyStock()]));
  const byCategory = Object.fromEntries(
    categories.rows.map((c) => [c.id, Object.fromEntries(branches.map((b) => [b.id, emptyCategoryCell()]))]),
  );
  for (const r of rows) {
    const values = {
      products: Number(r.products),
      withStock: Number(r.with_stock),
      withoutCost: Number(r.without_cost),
      withoutPrice: Number(r.without_price),
      low: Number(r.low),
      out: Number(r.out),
      expired: Number(r.expired),
      red: Number(r.red),
      yellow: Number(r.yellow),
      costCents: centsFromDb(r.cost_cents),
      saleCents: centsFromDb(r.sale_cents),
    };
    addInto(byBranch[r.branch_id], values);
    const cell = byCategory[r.category_id]?.[r.branch_id];
    if (cell) addInto(cell, { products: values.products, costCents: values.costCents, withoutCost: values.withoutCost });
  }
  return {
    today,
    branches: branches.map((b) => ({ id: b.id, name: b.name })),
    stock: { byBranch, total: Object.values(byBranch).reduce(addInto, emptyStock()) },
    categories: categories.rows.map((c) => ({
      id: c.id,
      name: c.name,
      byBranch: byCategory[c.id],
      total: Object.values(byCategory[c.id]).reduce(addInto, emptyCategoryCell()),
    })),
  };
}

function validatePeriod(from, to) {
  const fields = {};
  if (!isIsoDate(from)) fields.from = 'Seleccionar la fecha Desde.';
  if (!isIsoDate(to)) fields.to = 'Seleccionar la fecha Hasta.';
  if (!fields.from && !fields.to && from > to) fields.to = 'La fecha Hasta tiene que ser igual o posterior a Desde.';
  if (Object.keys(fields).length) throw new ValidationError(fields);
  return { from, to };
}

function emptyMovements() {
  return {
    entries: 0,
    entryCostCents: 0,
    entriesWithoutCost: 0,
    outputs: Object.fromEntries(OUTPUT_REASONS.map((reason) => [reason, 0])),
    saleCents: 0,
    salesWithoutPrice: 0,
    voids: 0,
  };
}

function addMovements(target, source) {
  for (const key of ['entries', 'entryCostCents', 'entriesWithoutCost', 'saleCents', 'salesWithoutPrice', 'voids']) {
    target[key] += source[key];
  }
  for (const reason of Object.keys(source.outputs)) target.outputs[reason] = (target.outputs[reason] ?? 0) + source.outputs[reason];
  return target;
}

// Entradas y salidas del período por sucursal, sin las que después se anularon. `from` y `to` son
// fechas locales y se comparan contra la fecha local en que ocurrió cada operación.
export async function movementsReport(db, { from, to, timeZone }) {
  const period = validatePeriod(from, to);
  const branches = await listBranches(db);
  const { rows } = await db.query(
    `WITH ops AS (
       SELECT o.id, o.branch_id, o.product_id, o.kind, o.reason,
              EXISTS (SELECT 1 FROM operations v WHERE v.voids_operation_id = o.id) AS voided
         FROM operations o JOIN branches b ON b.id = o.branch_id AND b.active
        WHERE (o.occurred_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
     ), op_values AS (
       SELECT ops.id, ops.branch_id, ops.product_id, ops.kind, ops.reason, ops.voided,
              sum(m.quantity) AS quantity,
              sum(round(m.quantity * m.unit_cost_cents)) AS entry_cost,
              bool_or(m.unit_cost_cents IS NULL) AS missing_cost
         FROM ops JOIN movements m ON m.operation_id = ops.id
        GROUP BY ops.id, ops.branch_id, ops.product_id, ops.kind, ops.reason, ops.voided
     )
     SELECT v.branch_id, v.kind, v.reason,
            count(*) AS operations,
            coalesce(sum(v.entry_cost) FILTER (WHERE v.kind = 'entry'), 0)::text AS entry_cost_cents,
            count(*) FILTER (WHERE v.kind = 'entry' AND v.missing_cost) AS entries_without_cost,
            coalesce(sum(round(-v.quantity * pp.sale_price_cents)) FILTER (WHERE v.kind = 'output'), 0)::text AS sale_cents,
            count(*) FILTER (WHERE v.kind = 'output' AND pp.sale_price_cents IS NULL) AS without_price
       FROM op_values v
       LEFT JOIN product_prices pp ON pp.product_id = v.product_id AND pp.branch_id = v.branch_id
      WHERE NOT v.voided
      GROUP BY v.branch_id, v.kind, v.reason`,
    [period.from, period.to, timeZone],
  );
  const byBranch = Object.fromEntries(branches.map((b) => [b.id, emptyMovements()]));
  for (const r of rows) {
    const target = byBranch[r.branch_id];
    const count = Number(r.operations);
    if (r.kind === 'entry') {
      target.entries += count;
      target.entryCostCents += centsFromDb(r.entry_cost_cents);
      target.entriesWithoutCost += Number(r.entries_without_cost);
    } else if (r.kind === 'output') {
      target.outputs[r.reason] = (target.outputs[r.reason] ?? 0) + count;
      if (r.reason === 'Venta') {
        target.saleCents += centsFromDb(r.sale_cents);
        target.salesWithoutPrice += Number(r.without_price);
      }
    } else {
      target.voids += count;
    }
  }
  return {
    ...period,
    branches: branches.map((b) => ({ id: b.id, name: b.name })),
    byBranch,
    total: Object.values(byBranch).reduce(addMovements, emptyMovements()),
  };
}
