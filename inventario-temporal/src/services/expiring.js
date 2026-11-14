import { isUuid, likePattern } from '../domain/validation.js';
import { EXPIRY_LABELS, expiryStatus } from '../../public/js/shared/expiry.js';
import { formatDate } from '../../public/js/shared/format.js';
import { centsFromDb, centsToPlain } from '../../public/js/shared/money.js';
import { quantityFromDb } from '../../public/js/shared/quantity.js';
import { plainQuantity, toCsv } from './export.js';
import { queryPage } from './paging.js';

// 'soon' junta lo vencido y lo que vence dentro de los días del aviso amarillo: lo que hay que revisar.
export const EXPIRING_FILTERS = ['soon', 'expired', 'red', 'yellow', 'all'];

// Lotes con existencia y fecha de vencimiento de una sucursal, del que vence antes al que vence después.
// Los marcadores $1 a $7 son los mismos para la lista y para el CSV; la lista agrega el total para paginar.
function expiringQuery({ branchId, status = 'soon', q = '', categoryId = null }, settings, today, { withTotal = false } = {}) {
  const filter = EXPIRING_FILTERS.includes(status) ? status : 'soon';
  const sql = `
    SELECT ${withTotal ? 'count(*) OVER () AS total, ' : ''}b.id, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on,
           (b.expires_on - $2::date) AS days_left,
           p.id AS product_id, p.code, p.name, p.unit, p.active, c.name AS category_name,
           pp.cost_cents, sum(m.quantity)::text AS stock, round(sum(m.quantity) * pp.cost_cents)::text AS value_cents
      FROM batches b
      JOIN products p ON p.id = b.product_id
      JOIN categories c ON c.id = p.category_id
      JOIN movements m ON m.batch_id = b.id
      LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = b.branch_id
     WHERE b.branch_id = $1
       AND b.expires_on IS NOT NULL
       AND ($5 = '' OR p.name ILIKE '%' || $5 || '%' OR p.code ILIKE '%' || $5 || '%' OR b.lot_code ILIKE '%' || $5 || '%')
       AND ($6::uuid IS NULL OR p.category_id = $6)
       AND CASE $7
             WHEN 'expired' THEN b.expires_on < $2::date
             WHEN 'red' THEN b.expires_on >= $2::date AND b.expires_on <= $2::date + $3::int
             WHEN 'yellow' THEN b.expires_on > $2::date + $3::int AND b.expires_on <= $2::date + $4::int
             WHEN 'soon' THEN b.expires_on <= $2::date + $4::int
             ELSE true
           END
     GROUP BY b.id, p.id, c.name, pp.cost_cents
    HAVING sum(m.quantity) > 0
     ORDER BY b.expires_on, lower(p.name), b.id`;
  const params = [
    branchId,
    today,
    settings.expiryRedDays,
    settings.expiryYellowDays,
    likePattern(q),
    isUuid(categoryId) ? categoryId : null,
    filter,
  ];
  return { sql, params };
}

const statusOf = (expiresOn, settings, today) =>
  expiryStatus(expiresOn, today, { yellowDays: settings.expiryYellowDays, redDays: settings.expiryRedDays });

function batchRow(r, settings, today) {
  return {
    id: r.id,
    lotCode: r.lot_code,
    expiresOn: r.expires_on,
    daysLeft: r.days_left,
    expiryStatus: statusOf(r.expires_on, settings, today),
    productId: r.product_id,
    code: r.code,
    productName: r.name,
    unit: r.unit,
    active: r.active,
    categoryName: r.category_name,
    stock: quantityFromDb(r.stock),
    costCents: centsFromDb(r.cost_cents),
    valueCents: centsFromDb(r.value_cents),
  };
}

export async function listExpiringBatches(db, filters, paging, settings, today) {
  const { sql, params } = expiringQuery(filters, settings, today, { withTotal: true });
  return queryPage(db, `${sql} LIMIT $8 OFFSET $9`, params, paging, (r) => batchRow(r, settings, today));
}

// "Días para vencer" es negativo si el lote ya venció.
export async function expiringCsv(db, filters, settings, today) {
  const { sql, params } = expiringQuery(filters, settings, today);
  const { rows } = await db.query(sql, params);
  return toCsv(
    ['Código', 'Producto', 'Categoría', 'Unidad', 'Lote', 'Vence', 'Estado', 'Días para vencer', 'Existencia', 'Costo', 'Valor al costo'],
    rows.map((r) => [
      r.code,
      r.name,
      r.category_name,
      r.unit,
      r.lot_code,
      formatDate(r.expires_on),
      EXPIRY_LABELS[statusOf(r.expires_on, settings, today)],
      r.days_left,
      plainQuantity(quantityFromDb(r.stock)),
      centsToPlain(centsFromDb(r.cost_cents)),
      centsToPlain(centsFromDb(r.value_cents)),
    ]),
  );
}
