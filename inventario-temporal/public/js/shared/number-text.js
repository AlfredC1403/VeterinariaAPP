const GROUPED = /^\d{1,3}(,\d{3})+(\.\d*)?$/;

// Quita la coma de miles. Devuelve null si la coma no separa grupos de tres cifras
// ("1,5" o "12,34"), para no leer como 15 o 1234 lo que se quiso escribir con coma decimal.
export function withoutThousands(text) {
  if (!text.includes(',')) return text;
  return GROUPED.test(text) ? text.replaceAll(',', '') : null;
}
