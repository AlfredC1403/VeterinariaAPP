import { formatDate, formatDateTime, formatQuantity } from '../../public/js/shared/format.js';
import { centsFromDb } from '../../public/js/shared/money.js';
import { quantityFromDb } from '../../public/js/shared/quantity.js';

// Montos en el CSV sin "L" ni separador de miles, para que Excel los lea como números.
function plainMoney(cents) {
  if (cents === null) return '';
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function plainQuantity(milli) {
  return formatQuantity(milli).replaceAll(',', '');
}

export function toCsv(header, rows) {
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    // Evita que Excel interprete el texto como fórmula.
    const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text) ? `'${text}` : text;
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
      plainMoney(centsFromDb(r.sale_price_cents)),
      plainMoney(centsFromDb(r.cost_cents)),
    ]),
  );
}

const KIND_LABELS = { entry: 'Entrada', output: 'Salida', void: 'Anulación' };

export async function operationsCsv(db, branchId, timeZone) {
  const { rows } = await db.query(
    `SELECT o.id, o.kind, o.reason, o.note, o.created_at, o.voids_operation_id, p.code, p.name, p.unit,
            u.full_name, b.lot_code, to_char(b.expires_on, 'YYYY-MM-DD') AS expires_on, m.quantity::text AS quantity, m.unit_cost_cents
       FROM operations o
       JOIN movements m ON m.operation_id = o.id
       JOIN batches b ON b.id = m.batch_id
       JOIN products p ON p.id = o.product_id
       JOIN users u ON u.id = o.user_id
      WHERE o.branch_id = $1
      ORDER BY o.created_at, o.id`,
    [branchId],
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
    ],
    rows.map((r) => [
      formatDateTime(r.created_at, timeZone),
      KIND_LABELS[r.kind],
      r.reason,
      r.code,
      r.name,
      r.unit,
      r.lot_code,
      r.expires_on ? formatDate(r.expires_on) : '',
      plainQuantity(quantityFromDb(r.quantity)),
      plainMoney(centsFromDb(r.unit_cost_cents)),
      r.full_name,
      r.note,
      r.id,
      r.voids_operation_id,
    ]),
  );
}
