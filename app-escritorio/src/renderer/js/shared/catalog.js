import { normalizeText } from './text.js';

// Categorías y unidades: límites y avisos, los mismos en la pantalla y en la capa de datos (RD-32).
export const CATALOG_NAME_MAX = 60;

export const CATALOGS = {
  category: { noun: 'categoría', plural: 'categorías', lowercase: false },
  unit: { noun: 'unidad', plural: 'unidades', lowercase: true },
};

// Sin espacios de más; la unidad va en minúscula, como se lee en "2.5 libras".
export function cleanCatalogName(kind, value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return CATALOGS[kind].lowercase ? name.toLocaleLowerCase('es') : name;
}

export function catalogNameProblem(kind, value) {
  const name = cleanCatalogName(kind, value);
  if (!name) return `Ingresar el nombre de la ${CATALOGS[kind].noun}.`;
  if (name.length > CATALOG_NAME_MAX) return `El nombre admite hasta ${CATALOG_NAME_MAX} caracteres.`;
  return '';
}

// "Galón" y "galon" son la misma unidad: se comparan sin mayúsculas ni tildes. La ñ es otra letra: "año" no es "ano".
export const catalogKey = (name) =>
  String(name ?? '')
    .normalize('NFC')
    .toLowerCase()
    .split('ñ')
    .map(normalizeText)
    .join('ñ');

// El aviso depende de si la que ya existe está desactivada y de si se está agregando o cambiando el nombre.
export function duplicateMessage(kind, { inactive = false, renaming = false } = {}) {
  const { noun, plural } = CATALOGS[kind];
  if (inactive) return `Ya existe una ${noun} desactivada con ese nombre. Activarla en la lista de ${plural}.`;
  if (renaming) return `Ya existe otra ${noun} con ese nombre. Escribir un nombre distinto.`;
  return `Ya existe una ${noun} con ese nombre. Elegirla en la lista al crear el producto.`;
}
