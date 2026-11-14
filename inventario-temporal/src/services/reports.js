// Reportes que comparan las sucursales activas. Cada sucursal tiene sus propios productos, así que
// se comparan totales y categorías (que son comunes a todas), nunca producto contra producto.
import { OUTPUT_REASONS, ValidationError, isIsoDate, isUuid, likePattern } from '../domain/validation.js';
import { periodDays } from '../../public/js/shared/calendar.js';
import { MAX_REPORT_DAYS, MAX_REPORT_DAYS_MESSAGE } from '../../public/js/shared/constants.js';
import { centsFromDb } from '../../public/js/shared/money.js';
import { quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { listBranches } from './catalog.js';
import { queryPage } from './paging.js';
import { alertConditions, stockCte } from './stock-sql.js';

// Filtros comunes de los reportes. Sin sucursal o sin categoría, el reporte cubre todas.
// Los id llegan del texto de la URL; PostgreSQL los devuelve en minúsculas.
export async function reportFilters(db, input) {
  const branchId = input.branchId ? String(input.branchId).toLowerCase() : null;
  const categoryId = input.categoryId ? String(input.categoryId).toLowerCase() : null;
  const fields = {};
  const branches = await listBranches(db);
  if (branchId && !branches.some((b) => b.id === branchId)) fields.branchId = 'Seleccionar una sucursal activa.';
  if (categoryId) {
    const found = isUuid(categoryId) && (await db.query('SELECT 1 FROM categories WHERE id = $1', [categoryId])).rows[0];
    if (!found) fields.categoryId = 'Seleccionar una categoría.';
  }
  if (Object.keys(fields).length) throw new ValidationError(fields);
  return {
    branchId,
    categoryId,
    branches: branches.filter((b) => !branchId || b.id === branchId).map((b) => ({ id: b.id, name: b.name })),
  };
}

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
export async function inventoryReport(db, settings, today, filters) {
  const { branches, branchId, categoryId } = filters;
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
        AND ($5::uuid IS NULL OR p.branch_id = $5)
        AND ($6::uuid IS NULL OR p.category_id = $6)
      GROUP BY p.branch_id, p.category_id`,
    [quantityToDb(settings.lowStockMin), today, settings.expiryRedDays, settings.expiryYellowDays, branchId, categoryId],
  );
  const categories = await db.query(
    `SELECT id, name FROM categories c
      WHERE (c.active OR EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.active))
        AND ($1::uuid IS NULL OR c.id = $1)
      ORDER BY lower(name)`,
    [categoryId],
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
    if (!byBranch[r.branch_id]) continue;
    addInto(byBranch[r.branch_id], values);
    const cell = byCategory[r.category_id]?.[r.branch_id];
    if (cell) addInto(cell, { products: values.products, costCents: values.costCents, withoutCost: values.withoutCost });
  }
  return {
    today,
    branches,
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
  else if (!fields.from && !fields.to && periodDays(from, to) > MAX_REPORT_DAYS) fields.from = MAX_REPORT_DAYS_MESSAGE;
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

// Hasta 62 días la gráfica de ventas va por día; con más, por mes.
const MAX_DAILY_BUCKETS = 62;

function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// Todos los días o meses del período, también los que no tienen ventas, para que la gráfica no salte fechas.
function salesBuckets(from, to) {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  const buckets = [];
  if (days <= MAX_DAILY_BUCKETS) {
    for (let day = from; day <= to; day = addDays(day, 1)) buckets.push(day);
    return { bucket: 'day', keys: buckets };
  }
  for (let month = from.slice(0, 7); month <= to.slice(0, 7); ) {
    buckets.push(month);
    const [y, m] = month.split('-').map(Number);
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  return { bucket: 'month', keys: buckets };
}

// Operaciones del período que no se anularon después, con su cantidad y su costo de entrada.
// $1 y $2 son las fechas locales, $3 la zona horaria, $4 la sucursal y $5 la categoría.
const PERIOD_OPERATIONS = `
  WITH ops AS (
    SELECT o.id, o.branch_id, o.product_id, o.kind, o.reason, (o.occurred_at AT TIME ZONE $3)::date AS day,
           EXISTS (SELECT 1 FROM operations v WHERE v.voids_operation_id = o.id) AS voided,
           -- La anulación que deja una corrección no es una anulación para el reporte: la corregida la reemplaza.
           EXISTS (SELECT 1 FROM operations c WHERE c.corrects_operation_id = o.voids_operation_id) AS correction_void
      FROM operations o
      JOIN branches b ON b.id = o.branch_id AND b.active
      JOIN products p ON p.id = o.product_id
     WHERE (o.occurred_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
       AND ($4::uuid IS NULL OR o.branch_id = $4)
       AND ($5::uuid IS NULL OR p.category_id = $5)
  ), op_values AS (
    SELECT ops.id, ops.branch_id, ops.product_id, ops.kind, ops.reason, ops.day, ops.voided, ops.correction_void,
           sum(m.quantity) AS quantity,
           sum(round(m.quantity * m.unit_cost_cents)) AS entry_cost,
           bool_or(m.unit_cost_cents IS NULL) AS missing_cost
      FROM ops JOIN movements m ON m.operation_id = ops.id
     GROUP BY ops.id, ops.branch_id, ops.product_id, ops.kind, ops.reason, ops.day, ops.voided, ops.correction_void
  )`;

// Entradas y salidas del período por sucursal, sin las que después se anularon. `from` y `to` son
// fechas locales y se comparan contra la fecha local en que ocurrió cada operación.
// `sales` son las ventas del período por día o por mes, sumando las sucursales del filtro.
export async function movementsReport(db, { from, to, timeZone }, filters) {
  const period = validatePeriod(from, to);
  const { branches, branchId, categoryId } = filters;
  const { rows } = await db.query(
    `${PERIOD_OPERATIONS}
     SELECT v.branch_id, v.kind, v.reason, to_char(v.day, 'YYYY-MM-DD') AS day,
            count(*) AS operations,
            coalesce(sum(v.entry_cost) FILTER (WHERE v.kind = 'entry'), 0)::text AS entry_cost_cents,
            count(*) FILTER (WHERE v.kind = 'entry' AND v.missing_cost) AS entries_without_cost,
            coalesce(sum(round(-v.quantity * pp.sale_price_cents)) FILTER (WHERE v.kind = 'output'), 0)::text AS sale_cents,
            count(*) FILTER (WHERE v.kind = 'output' AND pp.sale_price_cents IS NULL) AS without_price
       FROM op_values v
       LEFT JOIN product_prices pp ON pp.product_id = v.product_id AND pp.branch_id = v.branch_id
      WHERE NOT v.voided AND NOT v.correction_void
      GROUP BY v.branch_id, v.kind, v.reason, v.day`,
    [period.from, period.to, timeZone, branchId, categoryId],
  );
  const byBranch = Object.fromEntries(branches.map((b) => [b.id, emptyMovements()]));
  const { bucket, keys } = salesBuckets(period.from, period.to);
  const sales = new Map(keys.map((key) => [key, { period: key, saleCents: 0, sales: 0 }]));
  for (const r of rows) {
    const target = byBranch[r.branch_id];
    if (!target) continue;
    const count = Number(r.operations);
    if (r.kind === 'entry') {
      target.entries += count;
      target.entryCostCents += centsFromDb(r.entry_cost_cents);
      target.entriesWithoutCost += Number(r.entries_without_cost);
    } else if (r.kind === 'output') {
      target.outputs[r.reason] = (target.outputs[r.reason] ?? 0) + count;
      if (r.reason === 'Venta') {
        const saleCents = centsFromDb(r.sale_cents);
        target.saleCents += saleCents;
        target.salesWithoutPrice += Number(r.without_price);
        const point = sales.get(bucket === 'day' ? r.day : r.day.slice(0, 7));
        point.saleCents += saleCents;
        point.sales += count;
      }
    } else {
      target.voids += count;
    }
  }
  return {
    ...period,
    branches,
    byBranch,
    total: Object.values(byBranch).reduce(addMovements, emptyMovements()),
    salesBucket: bucket,
    sales: [...sales.values()],
  };
}

// Un renglón por producto activo: existencia y valor de hoy, y lo que salió en el período.
// Sin precio, el valor queda en null para no mostrarlo como L 0.00; sin ventas en el período, es 0.
export async function productsReport(db, { from, to, timeZone, q }, filters, paging) {
  const period = validatePeriod(from, to);
  const search = likePattern(q ?? '');
  return queryPage(
    db,
    `${stockCte()}, period_ops AS (
       SELECT o.id, o.product_id, o.branch_id, o.reason, sum(-m.quantity) AS quantity
         FROM operations o
         JOIN movements m ON m.operation_id = o.id
         JOIN products p ON p.id = o.product_id
        WHERE o.kind = 'output'
          AND (o.occurred_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
          AND ($4::uuid IS NULL OR o.branch_id = $4)
          AND ($5::uuid IS NULL OR p.category_id = $5)
          AND NOT EXISTS (SELECT 1 FROM operations v WHERE v.voids_operation_id = o.id)
        GROUP BY o.id, o.product_id, o.branch_id, o.reason
     ), period_outputs AS (
       -- Cada venta se redondea a centavos antes de sumar, igual que en el reporte de movimientos.
       SELECT op.product_id,
              sum(op.quantity) AS quantity,
              coalesce(sum(op.quantity) FILTER (WHERE op.reason = 'Venta'), 0) AS sold,
              sum(round(op.quantity * pp.sale_price_cents)) FILTER (WHERE op.reason = 'Venta') AS sold_value
         FROM period_ops op
         LEFT JOIN product_prices pp ON pp.product_id = op.product_id AND pp.branch_id = op.branch_id
        GROUP BY op.product_id
     ), product_rows AS (
       SELECT p.id, p.name, p.code, p.unit, p.branch_id, b.name AS branch_name, c.name AS category_name,
              coalesce(ps.stock, 0) AS stock,
              CASE WHEN ps.stock > 0 AND pp.cost_cents IS NOT NULL THEN round(ps.stock * pp.cost_cents) END AS cost_value,
              CASE WHEN ps.stock > 0 AND pp.sale_price_cents IS NOT NULL THEN round(ps.stock * pp.sale_price_cents) END AS sale_value,
              coalesce(po.quantity, 0) AS outputs,
              coalesce(po.sold, 0) AS sold,
              CASE WHEN coalesce(po.sold, 0) = 0 THEN 0 ELSE po.sold_value END AS sold_value
         FROM products p
         JOIN branches b ON b.id = p.branch_id AND b.active
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN product_stock ps ON ps.product_id = p.id
         LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = p.branch_id
         LEFT JOIN period_outputs po ON po.product_id = p.id
        WHERE p.active
          AND ($4::uuid IS NULL OR p.branch_id = $4)
          AND ($5::uuid IS NULL OR p.category_id = $5)
          AND ($6 = '' OR p.name ILIKE '%' || $6 || '%' OR p.code ILIKE '%' || $6 || '%')
     )
     SELECT id, name, code, unit, branch_id, branch_name, category_name,
            stock::text, cost_value::text, sale_value::text, outputs::text, sold::text, sold_value::text,
            count(*) OVER () AS total
       FROM product_rows
      ORDER BY coalesce(cost_value, 0) DESC, lower(name), id
      LIMIT $7 OFFSET $8`,
    [period.from, period.to, timeZone, filters.branchId, filters.categoryId, search],
    paging,
    (r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      unit: r.unit,
      branchId: r.branch_id,
      branchName: r.branch_name,
      categoryName: r.category_name,
      stock: quantityFromDb(r.stock),
      costCents: centsFromDb(r.cost_value),
      saleCents: centsFromDb(r.sale_value),
      outputs: quantityFromDb(r.outputs),
      sold: quantityFromDb(r.sold),
      soldCents: centsFromDb(r.sold_value),
    }),
  );
}
