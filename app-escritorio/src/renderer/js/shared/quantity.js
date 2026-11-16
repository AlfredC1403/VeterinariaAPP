// Cantidades en milésimas enteras (1 libra = 1000) para no usar decimales flotantes.
import { withoutThousands } from './number-text.js';

export const QUANTITY_SCALE = 1000;
const MAX_WHOLE_DIGITS = 11;
// La mayor cantidad que se escribe en la pantalla; la capa de datos usa el mismo límite (RD-32).
export const MAX_QUANTITY_MILLI = 10 ** MAX_WHOLE_DIGITS * QUANTITY_SCALE - 1;
export const QUANTITY_NOT_POSITIVE = 'La cantidad tiene que ser mayor que 0.';
export const QUANTITY_TOO_LARGE = 'La cantidad es demasiado grande.';
const QUANTITY_PATTERN = /^(\d*)(?:\.(\d*))?$/;

// El punto separa los decimales y la coma los miles, igual que en parseMoney y en
// lo que muestra formatQuantity: "1,500" son mil quinientos. Con required en false, vacío es null.
export function parseQuantity(input, { allowFraction = true, allowZero = false, required = true } = {}) {
  const raw = String(input ?? '').trim();
  if (raw === '') return required ? { ok: false, error: 'Ingresar la cantidad.' } : { ok: true, value: null };
  const notPositive = allowZero ? 'La cantidad no puede ser negativa.' : QUANTITY_NOT_POSITIVE;
  if (raw.startsWith('-')) return { ok: false, error: notPositive };
  const integerOnly = 'Este producto se maneja por unidad: la cantidad tiene que ser entera.';
  const text = withoutThousands(raw);
  if (text === null) {
    return {
      ok: false,
      error: allowFraction ? 'La coma solo separa miles, por ejemplo 1,500. Para decimales usar punto: 1.5.' : integerOnly,
    };
  }
  const match = QUANTITY_PATTERN.exec(text);
  if (!match || (match[1] === '' && !match[2])) {
    return {
      ok: false,
      error: allowFraction ? 'La cantidad tiene que ser un número, por ejemplo 2.5.' : 'La cantidad tiene que ser un número entero.',
    };
  }
  const [, whole, rawFraction = ''] = match;
  if (!allowFraction && Number(rawFraction || 0) !== 0) return { ok: false, error: integerOnly };
  if (rawFraction.length > 3) return { ok: false, error: 'La cantidad lleva como máximo 3 decimales, por ejemplo 2.125.' };
  if (whole.replace(/^0+/, '').length > MAX_WHOLE_DIGITS) return { ok: false, error: QUANTITY_TOO_LARGE };
  const value = Number(whole || 0) * QUANTITY_SCALE + Number(rawFraction.padEnd(3, '0'));
  if (value === 0 && !allowZero) return { ok: false, error: notPositive };
  return { ok: true, value };
}
