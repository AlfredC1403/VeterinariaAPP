// Las tablas que se desplazan de lado dejan fija su primera columna (app.css). Su ancho va en --sticky-column-width
// para que un control traído a la vista, con el teclado o con el mouse, quede a su derecha y no debajo.
const FIRST_HEAD_CELL = '.table-wrap > table > thead > tr:first-child > :first-child';

function setWidth(cell) {
  cell.closest('.table-wrap').style.setProperty('--sticky-column-width', `${Math.ceil(cell.getBoundingClientRect().width)}px`);
}

export function watchStickyColumns(root, Sizes = ResizeObserver, Changes = MutationObserver) {
  const sizes = new Sizes((entries) => {
    for (const { target } of entries) {
      // Una tabla que ya no está en pantalla se deja de seguir.
      if (target.isConnected) setWidth(target);
      else sizes.unobserve(target);
    }
  });
  const watched = new WeakSet();
  const scan = () => {
    for (const cell of root.querySelectorAll(FIRST_HEAD_CELL)) {
      if (watched.has(cell)) continue;
      watched.add(cell);
      // Al aparecer la tabla ya se mide, sin esperar el siguiente cuadro: la pantalla puede usarse enseguida.
      setWidth(cell);
      sizes.observe(cell);
    }
  };
  new Changes(scan).observe(root, { childList: true, subtree: true });
  scan();
}
