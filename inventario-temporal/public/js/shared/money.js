// Dinero en centavos enteros.
import { withoutThousands } from './number-text.js';

const MONEY_PATTERN = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

export function parseMoney(input, { required = true } = {}) {
  const raw = String(input ?? '')
    .trim()
    .replace(/^L\s*/i, '');
  if (raw === '') {
    return required ? { ok: false, error: 'Ingresar el monto.' } : { ok: true, value: null };
  }
  const text = withoutThousands(raw);
  if (text === null) return { ok: false, error: 'La coma solo separa miles, por ejemplo 1,250.00. Para los centavos usar punto: 125.50.' };
  const match = MONEY_PATTERN.exec(text);
  if (!match) {
    return { ok: false, error: 'El monto tiene que ser un número con hasta 2 decimales, por ejemplo 125.50.' };
  }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return { ok: true, value: cents };
}

// Monto sin "L" ni separador de miles: para el CSV y para llenar un campo de formulario.
export function centsToPlain(cents) {
  if (cents === null || cents === undefined) return '';
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function centsFromDb(value) {
  if (value === null || value === undefined) return null;
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) throw new TypeError('Monto fuera de rango');
  return cents;
}
