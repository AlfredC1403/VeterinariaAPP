// Dinero en centavos enteros.
import { withoutThousands } from './number-text.js';
import { splitScaled } from './scaled.js';

const MAX_WHOLE_DIGITS = 12;
// El mayor monto que se escribe en la pantalla, L 999,999,999,999.99; la capa de datos usa el mismo límite (RD-32).
export const MAX_MONEY_CENTS = 10 ** (MAX_WHOLE_DIGITS + 2) - 1;
export const MONEY_NEGATIVE = 'El monto no puede ser negativo.';
export const MONEY_TOO_LARGE = 'El monto es demasiado grande. El máximo es L 999,999,999,999.99.';
const MONEY_PATTERN = /^(\d*)(?:\.(\d*))?$/;

export function parseMoney(input, { required = true } = {}) {
  const raw = String(input ?? '')
    .trim()
    .replace(/^L\s*/i, '');
  if (raw === '') {
    return required ? { ok: false, error: 'Ingresar el monto.' } : { ok: true, value: null };
  }
  if (raw.startsWith('-')) return { ok: false, error: MONEY_NEGATIVE };
  const text = withoutThousands(raw);
  if (text === null) return { ok: false, error: 'La coma solo separa miles, por ejemplo 1,250.00. Para los centavos usar punto: 125.50.' };
  const match = MONEY_PATTERN.exec(text);
  if (!match || (match[1] === '' && !match[2])) {
    return { ok: false, error: 'El monto tiene que ser un número, por ejemplo 125.50.' };
  }
  const [, whole, fraction = ''] = match;
  if (fraction.length > 2) return { ok: false, error: 'El monto lleva como máximo 2 decimales, por ejemplo 125.50.' };
  if (whole.replace(/^0+/, '').length > MAX_WHOLE_DIGITS) {
    return { ok: false, error: MONEY_TOO_LARGE };
  }
  return { ok: true, value: Number(whole || 0) * 100 + Number(fraction.padEnd(2, '0')) };
}

// Monto sin "L" ni separador de miles, para llenar un campo de formulario.
export function centsToPlain(cents) {
  if (cents === null || cents === undefined) return '';
  const { sign, whole, fraction } = splitScaled(cents, 100, 2);
  return `${sign}${whole.replaceAll(',', '')}.${fraction}`;
}
