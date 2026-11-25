// Para comparar textos sin mayúsculas ni tildes: "VACÚNA" y "vacuna" son iguales.
export function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

// Iniciales del avatar: primera letra de las dos primeras palabras, "Ana López" da "AL".
export function initials(fullName) {
  return String(fullName ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0].toUpperCase())
    .join('');
}

// Une nombres como se leen: "Principal", "Principal y Culuco", "Principal, Culuco y El Carbón".
export function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}
