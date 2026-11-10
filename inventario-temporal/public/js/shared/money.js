// Dinero en centavos enteros.

const MONEY_PATTERN = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

export function parseMoney(input, { required = true } = {}) {
  const text = String(input ?? '')
    .trim()
    .replace(/^L\s*/i, '')
    .replaceAll(',', '');
  if (text === '') {
    return required ? { ok: false, error: 'Ingresar el monto.' } : { ok: true, value: null };
  }
  const match = MONEY_PATTERN.exec(text);
  if (!match) {
    return { ok: false, error: 'El monto tiene que ser un número con hasta 2 decimales, por ejemplo 125.50.' };
  }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return { ok: true, value: cents };
}

export function centsFromDb(value) {
  if (value === null || value === undefined) return null;
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) throw new TypeError('Monto fuera de rango');
  return cents;
}
