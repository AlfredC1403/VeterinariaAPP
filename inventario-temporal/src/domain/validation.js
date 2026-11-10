// Validación de la capa de datos. Devuelve errores por campo con un mensaje que
// dice cómo corregirlo.
import { parseMoney } from '../../public/js/shared/money.js';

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

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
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
  if (!['cashier', 'admin'].includes(input.role)) fields.role = 'Seleccionar un rol.';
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
