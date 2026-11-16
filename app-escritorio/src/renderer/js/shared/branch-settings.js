// Límites de la configuración de la sucursal, los mismos en la pantalla y en la capa de datos (RD-32).
export const BRANCH_NAME_MAX = 60;

// Campos que son un número entero: rango y aviso si el valor no cabe.
const WHOLE_FIELDS = {
  expiryWarningDays: { min: 1, max: 365, message: 'Los días de la alerta amarilla tienen que ser un número entero de 1 a 365.' },
  expiryUrgentDays: { min: 1, max: 365, message: 'Los días de la alerta roja tienen que ser un número entero de 1 a 365.' },
  ticketWidthMm: { min: 58, max: 80, message: 'El ancho del ticket tiene que ser un número entero de 58 a 80.' },
};
export const URGENT_NOT_BEFORE_WARNING = 'Los días de la alerta roja tienen que ser menos que los de la amarilla.';

// Largo del texto de un campo entero: deja escribir decimales o cifras de más para que el aviso diga el rango.
export const WHOLE_TEXT_MAX = 6;

// Texto de un campo entero a número; NaN si no son solo cifras.
export function wholeNumber(text) {
  const raw = String(text ?? '').trim();
  return raw.length <= WHOLE_TEXT_MAX && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
}

// Aviso para un campo entero, o '' si está bien. values trae los demás campos ya convertidos.
export function wholeFieldProblem(name, value, values = {}) {
  const { min, max, message } = WHOLE_FIELDS[name];
  if (!Number.isInteger(value) || value < min || value > max) return message;
  // Con la amarilla fuera de rango solo su campo avisa: la roja no se compara con un valor que no sirve.
  const warningOk = name === 'expiryUrgentDays' && !wholeFieldProblem('expiryWarningDays', values.expiryWarningDays);
  if (warningOk && value >= values.expiryWarningDays) return URGENT_NOT_BEFORE_WARNING;
  return '';
}

export const WHOLE_FIELD_NAMES = Object.keys(WHOLE_FIELDS);
