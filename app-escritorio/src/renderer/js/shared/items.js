import { normalizeText } from './text.js';
import { parseMoney } from './money.js';

// Productos y servicios: límites y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
export const ITEM_CODE_MAX = 20;
export const ITEM_NAME_MAX = 80;
export const SALE_UNIT_NAME_MAX = 40;
export const ZERO_PRICE = 'El precio tiene que ser mayor que 0.';
export const DUPLICATE_CODE = 'Ya hay un producto o servicio con ese código. Escribir otro.';
export const DUPLICATE_CODE_INACTIVE =
  'Ya hay un producto o servicio desactivado con ese código. Buscarlo en Desactivados y activarlo, o escribir otro código.';

export const cleanText = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

// "MED-001" y "med-001" son el mismo código; "Vacuna" encuentra "vacúna".
export const itemKey = (text) => normalizeText(cleanText(text));

export function codeProblem(value) {
  const code = cleanText(value);
  if (!code) return 'Ingresar el código.';
  if (code.length > ITEM_CODE_MAX) return `El código admite hasta ${ITEM_CODE_MAX} caracteres.`;
  return '';
}

export function nameProblem(value) {
  const name = cleanText(value);
  if (!name) return 'Ingresar el nombre.';
  if (name.length > ITEM_NAME_MAX) return `El nombre admite hasta ${ITEM_NAME_MAX} caracteres.`;
  return '';
}

export function saleUnitNameProblem(value) {
  const name = cleanText(value);
  if (!name) return 'Ingresar el nombre de la unidad de venta, por ejemplo Saco de 100 libras.';
  if (name.length > SALE_UNIT_NAME_MAX) return `El nombre admite hasta ${SALE_UNIT_NAME_MAX} caracteres.`;
  return '';
}

// Monto escrito en la pantalla: empty es el aviso si falta y zero, si 0 no vale.
export function moneyTextProblem(text, { empty, zero = null }) {
  if (!String(text ?? '').trim()) return empty;
  const parsed = parseMoney(text);
  if (!parsed.ok) return parsed.error;
  return zero && parsed.value === 0 ? zero : '';
}
