import { formatDate, formatDateTime, formatQuantity } from '../../public/js/shared/format.js';
import { KIND_LABELS } from '../../public/js/shared/constants.js';
import { centsFromDb, centsToPlain } from '../../public/js/shared/money.js';
import { quantityFromDb } from '../../public/js/shared/quantity.js';
import { operationFilters } from './inventory.js';

// Cantidad sin separador de miles, para que Excel la lea como número.
export function plainQuantity(milli) {
  return formatQuantity(milli).replaceAll(',', '');
}

export function toCsv(header, rows) {
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    // Evita que Excel interprete el texto como fórmula; un número negativo completo se deja como número.
    const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
    return /[",;\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [header, ...rows].map((row) => row.map(escape).join(',')).join('\r\n') + '\r\n';
}

export async function inventoryCsv(db, branchId) {
  const { rows } = await db.query(
    `SELECT p.code, p.name, c.name AS category, p.unit, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on,
            coalesce(sum(m.quantity), 0)::text AS stock, pp.sale_price_cents, pp.cost_cents
       FROM batches b
       JOIN products p ON p.id = b.product_id
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN movements m ON m.batch_id = b.id
       LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = b.branch_id
      WHERE b.branch_id = $1
      GROUP BY b.id, p.id, c.name, pp.sale_price_cents, pp.cost_cents
     HAVING coalesce(sum(m.quantity), 0) <> 0
      ORDER BY lower(p.name), b.expires_on NULLS LAST`,
    [branchId],
  );
  return toCsv(
    ['Código', 'Producto', 'Categoría', 'Unidad', 'Lote', 'Vence', 'Existencia', 'Precio de venta', 'Costo'],
    rows.map((r) => [
      r.code,
      r.name,
      r.category,
      r.unit,
      r.lot_code,
      r.expires_on,
      plainQuantity(quantityFromDb(r.stock)),
      centsToPlain(centsFromDb(r.sale_price_cents)),
      centsToPlain(centsFromDb(r.cost_cents)),
    ]),
  );
}

export async function operationsCsv(db, filters) {
  const { where, params } = operationFilters(filters);
  const { timeZone } = filters;
  const { rows } = await db.query(
    `SELECT o.id, o.kind, o.reason, o.note, o.occurred_at, o.created_at, o.voids_operation_id, o.corrects_operation_id, p.code, p.name, p.unit,
            u.full_name, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, m.quantity::text AS quantity, m.unit_cost_cents
       FROM operations o
       JOIN movements m ON m.operation_id = o.id
       JOIN batches b ON b.id = m.batch_id
       JOIN products p ON p.id = o.product_id
       JOIN users u ON u.id = o.user_id
      WHERE ${where}
      ORDER BY o.occurred_at, o.created_at, o.id`,
    params,
  );
  return toCsv(
    [
      'Fecha',
      'Tipo',
      'Motivo',
      'Código',
      'Producto',
      'Unidad',
      'Lote',
      'Vence',
      'Cantidad',
      'Costo unitario',
      'Usuario',
      'Nota',
      'Operación',
      'Anula a',
      'Corrige a',
      'Subida al servidor',
    ],
    rows.map((r) => [
      formatDateTime(r.occurred_at, timeZone),
      KIND_LABELS[r.kind],
      r.reason,
      r.code,
      r.name,
      r.unit,
      r.lot_code,
      r.expires_on ? formatDate(r.expires_on) : '',
      plainQuantity(quantityFromDb(r.quantity)),
      centsToPlain(centsFromDb(r.unit_cost_cents)),
      r.full_name,
      r.note,
      r.id,
      r.voids_operation_id,
      r.corrects_operation_id,
      formatDateTime(r.created_at, timeZone),
    ]),
  );
}
