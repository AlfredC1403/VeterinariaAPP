// Escala con la que se muestra un boceto pensado para escritorio dentro de un espacio más angosto. Devuelve 1 (sin
// escalar) si el espacio ya alcanza o si achicarlo lo dejaría por debajo de minScale, que no se leería; en ese caso
// el boceto se ve con su diseño de tableta o celular.
export function designScale({ stageWidth, desktopWidth, minScale }) {
  if (!(stageWidth > 0) || !(desktopWidth > 0)) return 1;
  const scale = stageWidth / desktopWidth;
  return scale >= 1 || scale < minScale ? 1 : scale;
}
