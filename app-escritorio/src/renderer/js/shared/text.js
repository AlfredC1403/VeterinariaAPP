// Para comparar textos sin mayúsculas ni tildes: "VACÚNA" y "vacuna" son iguales.
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
