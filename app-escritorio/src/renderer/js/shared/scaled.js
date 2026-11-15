// Parte un entero escalado (centavos, milésimas) en signo, parte entera con miles y decimales.
export function splitScaled(value, scale, digits) {
  if (!Number.isSafeInteger(value)) throw new TypeError(`Se esperaba un entero, llegó ${value}`);
  const abs = Math.abs(value);
  return {
    sign: value < 0 ? '-' : '',
    whole: groupThousands(String(Math.floor(abs / scale))),
    fraction: String(abs % scale).padStart(digits, '0'),
  };
}

export function groupThousands(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
