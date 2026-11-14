// Texto de los valores antes y después de la auditoría, con los mismos formatos de pantalla (RD-25).
import { KIND_LABELS, ROLE_LABELS } from './constants.js';
import { formatDateTime, formatMoney, formatQuantity } from './format.js';
import { quantityFromDb } from './quantity.js';

const FIELD_LABELS = {
  product: 'producto',
  name: 'nombre',
  code: 'código',
  quantity: 'cantidad',
  lotCode: 'lote',
  expiresOn: 'vence',
  unitCostCents: 'costo',
  salePriceCents: 'precio',
  costCents: 'costo',
  sale_price_cents: 'precio',
  cost_cents: 'costo',
  reason: 'motivo',
  note: 'nota',
  usedExpired: 'incluye vencido',
  kind: 'tipo',
  username: 'usuario',
  fullName: 'nombre',
  role: 'rol',
  branchName: 'sucursal',
  active: 'activo',
  locked: 'bloqueado',
  blocked: 'bloqueado en todos los equipos',
  unit: 'unidad',
  allows_fraction: 'por fracción',
  tracks_expiry: 'tiene vencimiento',
  expiryYellowDays: 'aviso amarillo (días)',
  expiryRedDays: 'aviso rojo (días)',
  lowStockMin: 'existencia mínima',
  occurredAt: 'registrada sin conexión el',
  operationDate: 'fecha de la operación',
  correctionReason: 'motivo de la corrección',
  productsRenamed: 'productos con la unidad renombrada',
};
const MONEY_FIELDS = new Set(['unitCostCents', 'salePriceCents', 'costCents', 'sale_price_cents', 'cost_cents']);
const HIDDEN_FIELDS = new Set(['copiedFrom', 'id', 'branchId', 'category_id', 'categoryId', 'createdAt', 'voidId', 'correctionId']);

function formatValue(key, value, timeZone) {
  if (value === true) return 'sí';
  if (value === false) return 'no';
  if (MONEY_FIELDS.has(key)) return formatMoney(Number(value));
  // En las operaciones la cantidad se guarda como el texto numeric de la base; en los ajustes, en milésimas.
  if (key === 'quantity') return formatQuantity(quantityFromDb(value));
  if (key === 'lowStockMin') return formatQuantity(Number(value));
  if (key === 'occurredAt') return formatDateTime(value, timeZone);
  if (key === 'role') return ROLE_LABELS[value] ?? value;
  if (key === 'kind') return KIND_LABELS[value] ?? value;
  return String(value);
}

export function describeAuditValue(value, { timeZone } = {}) {
  if (!value) return '';
  return Object.entries(value)
    .filter(([k, v]) => v !== null && v !== '' && !HIDDEN_FIELDS.has(k))
    .map(([k, v]) => `${FIELD_LABELS[k] ?? k}: ${formatValue(k, v, timeZone)}`)
    .join(' · ');
}
