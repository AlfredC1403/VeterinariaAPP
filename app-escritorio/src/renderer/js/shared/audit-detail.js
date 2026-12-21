import { ROLE_LABELS } from './permissions.js';
import { formatDateTime, formatDays, formatMillimeters, formatMoney, formatQuantity, formatQuantityWithUnit, NOT_SET } from './format.js';
import { ADJUSTMENT_REASONS, NO_EXPIRY, OPERATION_LABELS } from './inventory.js';
import { formatRate } from './sales.js';
import { balanceText } from './credit.js';
import { differenceText } from './cash.js';

const yesNo = (v) => (v ? 'sí' : 'no');
// "L 25.00 (10 %)" con porcentaje; solo el monto sin él.
const withRate = (cents, rate) => (rate ? `${formatMoney(cents)} (${formatRate(rate)})` : formatMoney(cents));

// Nombre y forma de mostrar cada dato que guarda la auditoría en valor anterior y nuevo.
const FIELDS = {
  // Siempre se nombra la unidad de venta, aunque no haya cambiado: dice a cuál se refiere el resto.
  saleUnitName: { label: 'Unidad de venta', always: true },
  // Ventas: el número dice de qué venta habla el resto.
  saleCode: { label: 'Venta', always: true },
  paymentCode: { label: 'Abono', always: true },
  customerName: { label: 'Cliente', always: true },
  // Caja: la fecha dice de qué día habla el resto.
  businessDate: { label: 'Caja del día', always: true },
  openingFundCents: { label: 'Fondo de apertura', always: true, show: formatMoney },
  configuredFundCents: { label: 'Fondo fijo de la configuración', always: true, show: formatMoney, empty: NOT_SET },
  withdrawalCents: { label: 'Monto de la salida', always: true, show: formatMoney },
  expectedCashCents: { label: 'Efectivo esperado', always: true, show: formatMoney },
  countedCashCents: { label: 'Efectivo contado', always: true, show: formatMoney },
  differenceCents: { label: 'Diferencia', always: true, show: differenceText },
  cashReason: { label: 'Motivo', always: true },
  fullName: { label: 'Nombre' },
  name: { label: 'Nombre' },
  code: { label: 'Código' },
  categoryName: { label: 'Categoría' },
  unitName: { label: 'Unidad' },
  allowsFraction: { label: 'Se vende con fracción', show: yesNo },
  tracksExpiry: { label: 'Lleva vencimiento', show: yesNo },
  costCents: { label: 'Costo', show: formatMoney },
  // La unidad del producto viene en el mismo registro: "100 libras".
  factorMilli: { label: 'Equivale a', show: (v, values) => formatQuantityWithUnit(v, values.productUnitName) },
  // El de un servicio se llama Precio sugerido, como en su pantalla.
  priceCents: { label: 'Precio', labels: { service: 'Precio sugerido' }, show: formatMoney },
  username: { label: 'Usuario' },
  role: { label: 'Puesto', show: (v) => ROLE_LABELS[v] ?? v },
  active: { label: 'Activo', show: yesNo },
  locked: { label: 'Bloqueado', show: yesNo },
  mustChangePassword: { label: 'Falta elegir su clave', show: yesNo },
  clockBack: { label: 'Se atrasó la hora de la computadora', always: true, show: yesNo },
  branchName: { label: 'Nombre de la sucursal' },
  expiryWarningDays: { label: 'Alerta amarilla', show: (v) => `${formatDays(v)} antes` },
  expiryUrgentDays: { label: 'Alerta roja', show: (v) => `${formatDays(v)} antes` },
  minQuantityMilli: { label: 'Cantidad mínima', show: formatQuantity, empty: NOT_SET },
  fixedFundCents: { label: 'Fondo fijo', show: formatMoney, empty: NOT_SET },
  ticketWidthMm: { label: 'Ancho del ticket', show: formatMillimeters },
  printerName: { label: 'Impresora del ticket', empty: 'Sin impresora' },
  // Inventario: la unidad del producto viene en el mismo registro para leer las cantidades.
  voidedKind: {
    label: 'Operación anulada',
    always: true,
    show: (v, values) => `${OPERATION_LABELS[v] ?? v} del ${formatDateTime(values.voidedAt)}`,
  },
  reason: { label: 'Motivo', always: true, show: (v) => ADJUSTMENT_REASONS[v] ?? v },
  quantityMilli: { label: 'Cantidad', always: true, show: (v, values) => formatQuantityWithUnit(v, values.productUnitName) },
  enteredQtyMilli: { label: 'Se registró como', always: true, show: (v, values) => `${formatQuantity(v)} × ${values.enteredUnitName}` },
  unitCostCents: {
    label: 'Costo',
    always: true,
    show: (v, values) => `${formatMoney(v)} por ${String(values.costUnitName).toLowerCase()}`,
  },
  expiresOn: { label: 'Vencimiento del lote', always: true, empty: NO_EXPIRY },
  lots: {
    label: 'Lotes',
    always: true,
    show: (v, values) =>
      v
        .map((lot) => `${lot.expiresOn ?? NO_EXPIRY.toLowerCase()}: ${formatQuantityWithUnit(lot.qtyMilli, values.productUnitName)}`)
        .join(', '),
  },
  note: { label: 'Nota', always: true },
  voidReason: { label: 'Motivo de la anulación', always: true },
  suggestedPriceCents: { label: 'Precio sugerido', always: true, show: formatMoney },
  chargedPriceCents: { label: 'Precio cobrado', always: true, show: formatMoney },
  lineDiscounts: {
    label: 'Descuentos por línea',
    always: true,
    show: (v) => (v.length ? v.map((d) => `${d.itemName} ${withRate(d.cents, d.rate)}`).join(', ') : 'ninguno'),
  },
  totalDiscountCents: { label: 'Descuento al total', always: true, show: (v, values) => withRate(v, values.totalDiscountRate) },
  totalCents: { label: 'Total de la venta', always: true, show: formatMoney },
  returnedLines: {
    label: 'Productos devueltos',
    always: true,
    show: (v) => v.map((l) => `${l.itemName}: ${formatQuantityWithUnit(l.qtyMilli, l.unitName)}`).join(', '),
  },
  refundCents: { label: 'Monto devuelto', always: true, show: formatMoney },
  returnReason: { label: 'Motivo de la devolución', always: true },
  stockMilli: { label: 'Existencia', show: (v, values) => formatQuantityWithUnit(v, values.productUnitName) },
  identity: { label: 'Identidad' },
  phone: { label: 'Teléfono' },
  creditLimitCents: { label: 'Límite de crédito', show: formatMoney },
  saleLimitCents: { label: 'Límite de crédito', always: true, show: formatMoney },
  paidCents: { label: 'Pagado al vender', always: true, show: formatMoney },
  creditCents: { label: 'A crédito', always: true, show: formatMoney },
  paymentCents: { label: 'Monto del abono', always: true, show: formatMoney },
  overLimit: { label: 'Pasó el límite', always: true, show: yesNo },
  balanceCents: { label: 'Saldo', show: balanceText },
};

const TARGET_LABELS = { category: 'Categoría', unit: 'Unidad', product: 'Producto', service: 'Servicio', customer: 'Cliente' };

const labelOf = (key, entity) => FIELDS[key].labels?.[entity] ?? FIELDS[key].label;

// empty: cómo se lee un valor vacío; los valores de la configuración dicen lo mismo que su pantalla.
// values es el resto del registro, para un dato que se lee junto a otro.
function show(key, value, values) {
  if (value === null || value === undefined || value === '') return FIELDS[key].empty ?? 'vacío';
  return String(FIELDS[key].show ? FIELDS[key].show(value, values) : value);
}

// Texto de la columna Detalle: a quién afectó la acción y qué cambió, en lenguaje de la persona.
export function auditDetail(row) {
  const parts = [];
  if (row.typedUsername) parts.push(`Usuario escrito: ${row.typedUsername}`);
  // targetId solo viene cuando lo afectado es un usuario: la propia persona no se repite.
  if (row.targetName && row.targetId !== row.userId) {
    parts.push(`${TARGET_LABELS[row.entity] ?? 'Afectado'}: ${row.targetName}`);
  }
  const before = row.before ?? {};
  const after = row.after ?? {};
  for (const key of Object.keys(FIELDS)) {
    const had = Object.hasOwn(before, key);
    const has = Object.hasOwn(after, key);
    if (had && has && before[key] !== after[key])
      parts.push(`${labelOf(key, row.entity)}: de ${show(key, before[key], before)} a ${show(key, after[key], after)}`);
    else if (has && (FIELDS[key].always || (!had && row.action.endsWith('_created')))) {
      parts.push(`${labelOf(key, row.entity)}: ${show(key, after[key], after)}`);
    }
  }
  // Un nombre que ya termina en punto no lleva otro.
  return parts.reduce((text, part) => (text ? `${text}${text.endsWith('.') ? ' ' : '. '}${part}` : part), '');
}
