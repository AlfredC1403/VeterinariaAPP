// Cantidades en milésimas enteras (1 libra = 1000) para no usar decimales flotantes.
import { withoutThousands } from './number-text.js';

export const QUANTITY_SCALE = 1000;
const QUANTITY_PATTERN = /^(\d{1,11})(?:\.(\d{1,3}))?$/;

// El punto separa los decimales y la coma los miles, igual que en parseMoney y en
// lo que muestra formatQuantity: "1,500" son mil quinientos.
export function parseQuantity(input, { allowFraction = true, allowZero = false } = {}) {
  const raw = String(input ?? '').trim();
  if (raw === '') return { ok: false, error: 'Ingresar la cantidad.' };
  const text = withoutThousands(raw);
  if (text === null) return { ok: false, error: 'La coma solo separa miles, por ejemplo 1,500. Para decimales usar punto: 1.5.' };
  const match = QUANTITY_PATTERN.exec(text);
  if (!match) {
    return {
      ok: false,
      error: allowFraction
        ? 'La cantidad tiene que ser un número con hasta 3 decimales, por ejemplo 2.5.'
        : 'La cantidad tiene que ser un número entero.',
    };
  }
  const fraction = (match[2] ?? '').padEnd(3, '0');
  if (!allowFraction && Number(fraction) !== 0) {
    return { ok: false, error: 'Este producto se maneja por unidad: la cantidad tiene que ser entera.' };
  }
  const value = Number(match[1]) * QUANTITY_SCALE + Number(fraction);
  if (value === 0 && !allowZero) return { ok: false, error: 'La cantidad tiene que ser mayor que 0.' };
  return { ok: true, value };
}

// Convierte el texto numeric de PostgreSQL ("-12.500") a milésimas.
export function quantityFromDb(text) {
  const raw = String(text ?? '0').trim();
  const negative = raw.startsWith('-');
  const [whole, fraction = ''] = raw.replace(/^[-+]/, '').split('.');
  const value = Number(whole) * QUANTITY_SCALE + Number(fraction.padEnd(3, '0').slice(0, 3));
  return negative ? -value : value;
}

export function quantityToDb(milli) {
  if (!Number.isSafeInteger(milli)) throw new TypeError('La cantidad tiene que ser un entero de milésimas');
  const sign = milli < 0 ? '-' : '';
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / QUANTITY_SCALE);
  const fraction = String(abs % QUANTITY_SCALE).padStart(3, '0');
  return `${sign}${whole}.${fraction}`;
}
