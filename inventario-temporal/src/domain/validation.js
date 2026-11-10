// Validación de la capa de datos. Devuelve errores por campo con un mensaje que
// dice cómo corregirlo.
import { parseMoney } from '../../public/js/shared/money.js';
import { OCCURRED_AT_MAX_AGE_DAYS, OCCURRED_AT_MAX_FUTURE_MINUTES } from '../../public/js/shared/constants.js';
import { ROLES } from '../../public/js/shared/permissions.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const OUTPUT_REASONS = ['Venta', 'Uso en consulta', 'Merma o daño', 'Vencido', 'Ajuste por conteo', 'Otro'];
export const ENTRY_REASONS = ['Compra', 'Inventario inicial', 'Devolución', 'Ajuste por conteo', 'Otro'];
export const UNITS = ['unidad', 'libra', 'kilogramo', 'caja', 'frasco', 'dosis', 'tableta', 'mililitro'];

export class ValidationError extends Error {
  constructor(fields, message = 'Revisar los campos marcados.') {
    super(message);
    this.fields = fields;
  }
}

export function isUuid(value) {
  return typeof value === 'string' && UUID.test(value);
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const ISO_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_FUTURE_MS = OCCURRED_AT_MAX_FUTURE_MINUTES * 60 * 1000;
const MAX_AGE_MS = OCCURRED_AT_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

// Date.parse acepta fechas imposibles (31 de noviembre pasa a 1 de diciembre); por eso se revisan aparte.
function parseOccurredAt(value) {
  const match = typeof value === 'string' ? ISO_DATE_TIME.exec(value) : null;
  if (!match || !isIsoDate(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59) return NaN;
  return Date.parse(value);
}

// Hora real de una operación registrada sin conexión. Vacía significa "ahora".
export function validateOccurredAt(value, now = new Date()) {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const time = parseOccurredAt(value);
  if (Number.isNaN(time)) return { ok: false, error: 'La hora de la operación no es válida. Registrarla de nuevo.' };
  if (time > now.getTime() + MAX_FUTURE_MS) {
    return { ok: false, error: 'La hora de la operación está adelantada. Revisar la fecha y la hora del equipo y registrarla de nuevo.' };
  }
  if (time < now.getTime() - MAX_AGE_MS) {
    return {
      ok: false,
      error: `La operación se registró hace más de ${OCCURRED_AT_MAX_AGE_DAYS} días y ya no se puede subir. Registrarla de nuevo con la fecha de hoy.`,
    };
  }
  return { ok: true, value: new Date(time).toISOString() };
}

// PostgreSQL rechaza el carácter nulo; los demás de control llegan al pegar texto y no se ven.
// eslint-disable-next-line no-control-regex -- buscar estos caracteres es justo lo que se quiere.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function text(value) {
  return typeof value === 'string' ? value.replace(CONTROL_CHARS, '').trim() : '';
}

// Escapa los comodines de LIKE para que % y _ escritos en una búsqueda se busquen tal cual.
export function likePattern(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function cleanText(value, maxLength) {
  const t = text(value);
  return t.length > maxLength ? t.slice(0, maxLength) : t;
}

export function validateProduct(input) {
  const fields = {};
  const name = text(input.name);
  if (!name) fields.name = 'Ingresar el nombre del producto.';
  else if (name.length > 120) fields.name = 'El nombre admite hasta 120 caracteres.';
  const code = text(input.code);
  if (code.length > 40) fields.code = 'El código admite hasta 40 caracteres.';
  if (!isUuid(input.categoryId)) fields.categoryId = 'Seleccionar una categoría.';
  if (!UNITS.includes(input.unit)) fields.unit = 'Seleccionar la unidad de medida.';
  const price = parseMoney(input.salePrice, { required: false });
  if (!price.ok) fields.salePrice = price.error;
  const cost = parseMoney(input.cost, { required: false });
  if (!cost.ok) fields.cost = cost.error;
  if (price.ok && cost.ok && price.value === null && cost.value !== null) {
    fields.salePrice = 'Ingresar el precio de venta para guardar el costo.';
  }
  if (Object.keys(fields).length) throw new ValidationError(fields);
  return {
    name,
    code: code || null,
    categoryId: input.categoryId,
    unit: input.unit,
    allowsFraction: input.allowsFraction === true,
    tracksExpiry: input.tracksExpiry === true,
    salePriceCents: price.value,
    costCents: cost.value,
  };
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'La contraseña necesita al menos 8 caracteres.';
  }
  if (password.length > 128) return 'La contraseña admite hasta 128 caracteres.';
  return null;
}

export function validateUser(input, { requirePassword }) {
  const fields = {};
  const username = text(input.username).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    fields.username = 'El usuario lleva de 3 a 40 letras sin tilde, números, punto o guion.';
  }
  const fullName = text(input.fullName);
  if (!fullName) fields.fullName = 'Ingresar el nombre de la persona.';
  else if (fullName.length > 120) fields.fullName = 'El nombre admite hasta 120 caracteres.';
  if (!ROLES.includes(input.role)) fields.role = 'Seleccionar un rol.';
  if (input.role === 'cashier' && !isUuid(input.branchId)) fields.branchId = 'Seleccionar la sucursal del cajero.';
  if (requirePassword || input.password) {
    const error = validatePassword(input.password);
    if (error) fields.password = error;
  }
  if (Object.keys(fields).length) throw new ValidationError(fields);
  return {
    username,
    fullName,
    role: input.role,
    branchId: input.role === 'cashier' ? input.branchId : null,
    password: input.password || null,
  };
}
