// Capturas del manual (Fase 14): una por página de la ayuda, dentro de la app para que se vean sin internet.
// Las genera herramientas/manual/capturas.js.
export const MANUAL_IMAGE_DIR = 'img/manual';

export const manualImageFile = (key) => `${key}.png`;

export const manualImageSrc = (key) => `${MANUAL_IMAGE_DIR}/${manualImageFile(key)}`;
