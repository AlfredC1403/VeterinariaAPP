import { ROLE_LABELS } from './permissions.js';
import { formatMoney, formatQuantity } from './format.js';

const yesNo = (v) => (v ? 'sí' : 'no');

// Nombre y forma de mostrar cada dato que guarda la auditoría en valor anterior y nuevo.
const FIELDS = {
  fullName: { label: 'Nombre' },
  username: { label: 'Usuario' },
  role: { label: 'Puesto', show: (v) => ROLE_LABELS[v] ?? v },
  active: { label: 'Activo', show: yesNo },
  locked: { label: 'Bloqueado', show: yesNo },
  mustChangePassword: { label: 'Falta elegir su clave', show: yesNo },
  branchName: { label: 'Nombre de la sucursal' },
  expiryWarningDays: { label: 'Alerta amarilla', show: (v) => `${v} días antes` },
  expiryUrgentDays: { label: 'Alerta roja', show: (v) => `${v} días antes` },
  minQuantityMilli: { label: 'Cantidad mínima', show: formatQuantity },
  fixedFundCents: { label: 'Fondo fijo', show: formatMoney },
  ticketWidthMm: { label: 'Ancho del ticket', show: (v) => `${v} mm` },
};

function show(key, value) {
  if (value === null || value === undefined || value === '') return 'vacío';
  return String(FIELDS[key].show ? FIELDS[key].show(value) : value);
}

// Texto de la columna Detalle: a quién afectó la acción y qué cambió, en lenguaje de la persona.
export function auditDetail(row) {
  const parts = [];
  if (row.typedUsername) parts.push(`Usuario escrito: ${row.typedUsername}`);
  if (row.targetName && row.targetId !== row.userId) parts.push(`Afectado: ${row.targetName}`);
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
