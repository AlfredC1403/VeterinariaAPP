import { normalizeText } from './text.js';
import { parseMoney } from './money.js';
import { formatQuantityWithUnit, pluralUnit } from './format.js';
import { QUANTITY_SCALE } from './quantity.js';

// Productos y servicios: límites y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
export const ITEM_CODE_MAX = 20;
export const ITEM_NAME_MAX = 80;
export const SALE_UNIT_NAME_MAX = 40;
// Búsqueda de las listas de Productos y Servicios.
export const ITEM_SEARCH = { maxlength: ITEM_NAME_MAX, 'aria-label': 'Buscar por nombre o código', placeholder: 'Nombre o código' };
export const ZERO_PRICE = 'El precio tiene que ser mayor que 0.';
export const DUPLICATE_CODE = 'Ya hay un producto o servicio con ese código. Escribir otro.';
export const DUPLICATE_CODE_INACTIVE =
  'Ya hay un producto o servicio desactivado con ese código. Buscarlo en Productos o en Servicios, con Mostrar: Desactivados, y activarlo, o escribir otro código.';
// La pantalla del producto distingue con este código que no existe de un fallo al leerlo.
export const PRODUCT_NOT_FOUND = 'product_not_found';
// Activas y desactivadas: la tabla del producto las muestra todas (RD-18).
export const SALE_UNITS_MAX = 10;
export const SALE_UNITS_FULL = `El producto ya tiene ${SALE_UNITS_MAX} unidades de venta, que es el máximo. Cambiar una que ya no se use, con Cambiar en su fila.`;

export const cleanText = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');

// "MED-001" y "med-001" son el mismo código; "Vacuna" encuentra "vacúna".
// A diferencia de catalogKey, la ñ pasa a n: quien busca "pina" encuentra "Piña", aunque no tenga la ñ a mano.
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

// Las unidades de venta equivalen a una cantidad de la unidad del producto: cambiarla cambiaría lo que vale cada una.
export function unitLockedProblem(unitName) {
  return `Este producto ya tiene unidades de venta, que equivalen a ${pluralUnit(unitName)}. La unidad no se puede cambiar: dejar ${unitName} o crear otro producto con la unidad nueva.`;
}

// Una unidad de venta de 1 libra repetiría la unidad del producto con otro precio.
export function singleUnitProblem(unitName) {
  return `Para vender ${formatQuantityWithUnit(QUANTITY_SCALE, unitName)} se usa el precio del producto, que se cambia en Cambiar datos. Escribir otra cantidad.`;
}

// La existencia se cuenta en la unidad del producto: con movimientos, cambiarla cambiaría lo ya registrado (plan, Fase 4).
export function unitMovedProblem(unitName) {
  return `Este producto ya tiene movimientos de inventario contados en ${pluralUnit(unitName)}. La unidad no se puede cambiar: dejar ${unitName} o crear otro producto con la unidad nueva.`;
}

// Sin fracción, la existencia tiene que ser entera en cada lote, o quedaría algo que no se puede vender.
export const FRACTION_STOCK =
  'Este producto tiene existencia con decimales. Hacer un ajuste para dejar cada lote en cantidades enteras antes de quitar la fracción.';

// Los lotes con existencia tienen fecha o no según cómo estaba el producto al registrarlos.
export const EXPIRY_STOCK =
  'Este producto tiene existencia. Para cambiar si lleva vencimiento, la existencia tiene que estar en 0: hacer antes un ajuste o crear otro producto.';

export const FACTOR_LOCKED =
  'Este producto ya tiene movimientos de inventario, así que la equivalencia no se puede cambiar. Para venderlo con otra equivalencia, agregar otra unidad de venta.';
