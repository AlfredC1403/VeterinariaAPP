import { ROLE_LABELS } from './permissions.js';
import { formatDays, formatMillimeters, formatMoney, formatQuantity, NOT_SET } from './format.js';

const yesNo = (v) => (v ? 'sí' : 'no');

// Nombre y forma de mostrar cada dato que guarda la auditoría en valor anterior y nuevo.
const FIELDS = {
  fullName: { label: 'Nombre' },
  name: { label: 'Nombre' },
  username: { label: 'Usuario' },
  role: { label: 'Puesto', show: (v) => ROLE_LABELS[v] ?? v },
  active: { label: 'Activo', show: yesNo },
  locked: { label: 'Bloqueado', show: yesNo },
  mustChangePassword: { label: 'Falta elegir su clave', show: yesNo },
  branchName: { label: 'Nombre de la sucursal' },
  expiryWarningDays: { label: 'Alerta amarilla', show: (v) => `${formatDays(v)} antes` },
  expiryUrgentDays: { label: 'Alerta roja', show: (v) => `${formatDays(v)} antes` },
  minQuantityMilli: { label: 'Cantidad mínima', show: formatQuantity, empty: NOT_SET },
  fixedFundCents: { label: 'Fondo fijo', show: formatMoney, empty: NOT_SET },
  ticketWidthMm: { label: 'Ancho del ticket', show: formatMillimeters },
};

const TARGET_LABELS = { category: 'Categoría', unit: 'Unidad' };

// empty: cómo se lee un valor vacío; los valores de la configuración dicen lo mismo que su pantalla.
function show(key, value) {
  if (value === null || value === undefined || value === '') return FIELDS[key].empty ?? 'vacío';
  return String(FIELDS[key].show ? FIELDS[key].show(value) : value);
}

// Texto de la columna Detalle: a quién afectó la acción y qué cambió, en lenguaje de la persona.
export function auditDetail(row) {
  const parts = [];
  if (row.typedUsername) parts.push(`Usuario escrito: ${row.typedUsername}`);
  // targetId solo viene cuando lo afectado es un usuario: la propia persona no se repite.
  if (row.targetName && (row.targetId === null || row.targetId !== row.userId)) {
    parts.push(`${TARGET_LABELS[row.entity] ?? 'Afectado'}: ${row.targetName}`);
  }
  const before = row.before ?? {};
  const after = row.after ?? {};
  for (const key of Object.keys(FIELDS)) {
    const had = Object.hasOwn(before, key);
    const has = Object.hasOwn(after, key);
    if (had && has && before[key] !== after[key])
      parts.push(`${FIELDS[key].label}: de ${show(key, before[key])} a ${show(key, after[key])}`);
    else if (!had && has && row.action.endsWith('_created')) parts.push(`${FIELDS[key].label}: ${show(key, after[key])}`);
  }
  // Un nombre que ya termina en punto no lleva otro.
  return parts.reduce((text, part) => (text ? `${text}${text.endsWith('.') ? ' ' : '. '}${part}` : part), '');
}
