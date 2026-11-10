import { HttpError, pageResult } from '../http/http.js';
import { ValidationError, isUuid, validateProduct } from '../domain/validation.js';
import { parseMoney, centsFromDb } from '../../public/js/shared/money.js';
import { quantityFromDb, quantityToDb } from '../../public/js/shared/quantity.js';
import { expiryStatus } from '../../public/js/shared/expiry.js';
import { audit } from './audit.js';

const STATUS_FILTERS = ['all', 'low', 'expiring', 'expired', 'out'];

function productRow(row, settings, today) {
  const stock = quantityFromDb(row.stock);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    unit: row.unit,
    allowsFraction: row.allows_fraction,
    tracksExpiry: row.tracks_expiry,
    active: row.active,
    stock,
    lowStock: stock <= settings.lowStockMin,
    nextExpiry: row.next_expiry,
    expiryStatus: expiryStatus(row.next_expiry, today, {
      yellowDays: settings.expiryYellowDays,
      redDays: settings.expiryRedDays,
    }),
    salePriceCents: centsFromDb(row.sale_price_cents),
    costCents: centsFromDb(row.cost_cents),
  };
}

const STOCK_CTE = `
  WITH batch_stock AS (
    SELECT b.id, b.product_id, b.expires_on, coalesce(sum(m.quantity), 0) AS stock
      FROM batches b LEFT JOIN movements m ON m.batch_id = b.id
     WHERE b.branch_id = $1
     GROUP BY b.id
  ), product_stock AS (
    SELECT product_id, sum(stock) AS stock, min(expires_on) FILTER (WHERE stock > 0) AS next_expiry
      FROM batch_stock GROUP BY product_id
  )`;

// Lista de inventario de una sucursal con filtros. `today` es la fecha local aaaa-mm-dd.
export async function listInventory(
  db,
  { branchId, q = '', categoryId = null, status = 'all', includeInactive = false },
  paging,
  settings,
  today,
) {
  const filter = STATUS_FILTERS.includes(status) ? status : 'all';
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name, p.unit, p.allows_fraction,
            p.tracks_expiry, p.active, coalesce(ps.stock, 0)::text AS stock, to_char(ps.next_expiry, 'YYYY-MM-DD') AS next_expiry,
            pp.sale_price_cents, pp.cost_cents, count(*) OVER () AS total
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN product_stock ps ON ps.product_id = p.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $1
      WHERE ($2 OR p.active)
        AND ($3 = '' OR p.name ILIKE '%' || $3 || '%' OR p.code ILIKE '%' || $3 || '%')
        AND ($4::uuid IS NULL OR p.category_id = $4)
        AND CASE $5
              WHEN 'low' THEN coalesce(ps.stock, 0) <= $6::numeric
              WHEN 'out' THEN coalesce(ps.stock, 0) <= 0
              WHEN 'expiring' THEN ps.next_expiry IS NOT NULL AND ps.next_expiry >= $7::date AND ps.next_expiry <= $7::date + $8::int
              WHEN 'expired' THEN ps.next_expiry IS NOT NULL AND ps.next_expiry < $7::date
              ELSE true
            END
      ORDER BY lower(p.name)
      LIMIT $9 OFFSET $10`,
    [
      branchId,
      includeInactive,
      q.trim().slice(0, 100),
      isUuid(categoryId) ? categoryId : null,
      filter,
      quantityToDb(settings.lowStockMin),
      today,
      settings.expiryYellowDays,
      paging.pageSize,
      paging.offset,
    ],
  );
  return pageResult(
    rows.map((r) => productRow(r, settings, today)),
    rows.length ? Number(rows[0].total) : 0,
    paging,
  );
}

// Conteos del panel de inicio.
export async function inventoryAlerts(db, branchId, settings, today) {
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT
       count(*) FILTER (WHERE coalesce(ps.stock, 0) <= $2::numeric) AS low,
       count(*) FILTER (WHERE coalesce(ps.stock, 0) <= 0) AS out,
       count(*) FILTER (WHERE ps.next_expiry < $3::date) AS expired,
       count(*) FILTER (WHERE ps.next_expiry >= $3::date AND ps.next_expiry <= $3::date + $4::int) AS red,
       count(*) FILTER (WHERE ps.next_expiry > $3::date + $4::int AND ps.next_expiry <= $3::date + $5::int) AS yellow,
       count(*) AS products
       FROM products p LEFT JOIN product_stock ps ON ps.product_id = p.id
      WHERE p.active`,
    [branchId, quantityToDb(settings.lowStockMin), today, settings.expiryRedDays, settings.expiryYellowDays],
  );
  const r = rows[0];
  return {
    low: Number(r.low),
    out: Number(r.out),
    expired: Number(r.expired),
    red: Number(r.red),
    yellow: Number(r.yellow),
    products: Number(r.products),
  };
}

export async function getProduct(db, id, branchId, settings, today) {
  if (!isUuid(id)) throw new HttpError(404, 'El producto no existe.');
  const { rows } = await db.query(
    `${STOCK_CTE}
     SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name, p.unit, p.allows_fraction,
            p.tracks_expiry, p.active, coalesce(ps.stock, 0)::text AS stock, to_char(ps.next_expiry, 'YYYY-MM-DD') AS next_expiry,
            pp.sale_price_cents, pp.cost_cents
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN product_stock ps ON ps.product_id = p.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $1
      WHERE p.id = $2`,
    [branchId, id],
  );
  if (!rows[0]) throw new HttpError(404, 'El producto no existe.');
  const product = productRow(rows[0], settings, today);
  const batches = await db.query(
    `SELECT b.id, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, b.created_at,
            coalesce(sum(m.quantity), 0)::text AS stock
       FROM batches b LEFT JOIN movements m ON m.batch_id = b.id
      WHERE b.product_id = $1 AND b.branch_id = $2
      GROUP BY b.id
     HAVING coalesce(sum(m.quantity), 0) > 0
      ORDER BY b.expires_on NULLS LAST, b.created_at`,
    [id, branchId],
  );
  product.batches = batches.rows.map((b) => ({
    id: b.id,
    lotCode: b.lot_code,
    expiresOn: b.expires_on,
    stock: quantityFromDb(b.stock),
    expiryStatus: expiryStatus(b.expires_on, today, { yellowDays: settings.expiryYellowDays, redDays: settings.expiryRedDays }),
  }));
  return product;
}

async function snapshot(db, id, branchId) {
  const { rows } = await db.query(
    `SELECT p.code, p.name, p.category_id, p.unit, p.allows_fraction, p.tracks_expiry, p.active,
            pp.sale_price_cents, pp.cost_cents
       FROM products p LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = $2
      WHERE p.id = $1`,
    [id, branchId],
  );
  return rows[0] ?? null;
}

function duplicateProduct(error) {
  if (error.code === '23505') {
    const field = String(error.constraint).includes('code') ? 'code' : 'name';
    throw new ValidationError({
      [field]: field === 'code' ? 'Ya existe un producto con ese código.' : 'Ya existe un producto con ese nombre.',
    });
  }
  if (error.code === '23503') throw new ValidationError({ categoryId: 'Seleccionar una categoría.' });
  throw error;
}

async function upsertPrice(db, productId, branchId, salePriceCents, costCents) {
  await db.query(
    `INSERT INTO product_prices (product_id, branch_id, sale_price_cents, cost_cents) VALUES ($1, $2, $3, $4)
     ON CONFLICT (product_id, branch_id) DO UPDATE SET sale_price_cents = $3, cost_cents = $4, updated_at = now()`,
    [productId, branchId, salePriceCents, costCents],
  );
}

export async function createProduct(db, actor, branchId, input) {
  const data = validateProduct(input);
  let id;
  try {
    const { rows } = await db.query(
      `INSERT INTO products (code, name, category_id, unit, allows_fraction, tracks_expiry, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [data.code, data.name, data.categoryId, data.unit, data.allowsFraction, data.tracksExpiry, actor.id],
    );
    id = rows[0].id;
  } catch (error) {
    duplicateProduct(error);
  }
  if (data.salePriceCents !== null) await upsertPrice(db, id, branchId, data.salePriceCents, data.costCents);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'product_created',
    entity: 'product',
    entityId: id,
    after: await snapshot(db, id, branchId),
  });
  return id;
}

export async function updateProduct(db, actor, branchId, id, input) {
  if (!isUuid(id)) throw new HttpError(404, 'El producto no existe.');
  const before = await snapshot(db, id, branchId);
  if (!before) throw new HttpError(404, 'El producto no existe.');
  const data = validateProduct(input);
  const active = input.active !== false;
  try {
    await db.query(
      `UPDATE products SET code = $2, name = $3, category_id = $4, unit = $5, allows_fraction = $6,
              tracks_expiry = $7, active = $8, updated_at = now() WHERE id = $1`,
      [id, data.code, data.name, data.categoryId, data.unit, data.allowsFraction, data.tracksExpiry, active],
    );
  } catch (error) {
    duplicateProduct(error);
  }
  if (data.salePriceCents !== null) await upsertPrice(db, id, branchId, data.salePriceCents, data.costCents);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'product_updated',
    entity: 'product',
    entityId: id,
    before,
    after: await snapshot(db, id, branchId),
  });
}

export async function setPrice(db, actor, branchId, id, input) {
  if (!isUuid(id)) throw new HttpError(404, 'El producto no existe.');
  const before = await snapshot(db, id, branchId);
  if (!before) throw new HttpError(404, 'El producto no existe.');
  const fields = {};
  const price = parseMoney(input.salePrice);
  if (!price.ok) fields.salePrice = price.error;
  const cost = parseMoney(input.cost, { required: false });
  if (!cost.ok) fields.cost = cost.error;
  if (Object.keys(fields).length) throw new ValidationError(fields);
  await upsertPrice(db, id, branchId, price.value, cost.value);
  await audit(db, {
    userId: actor.id,
    branchId,
    action: 'price_changed',
    entity: 'product',
    entityId: id,
    before: { salePriceCents: centsFromDb(before.sale_price_cents), costCents: centsFromDb(before.cost_cents) },
    after: { salePriceCents: price.value, costCents: cost.value },
  });
}
