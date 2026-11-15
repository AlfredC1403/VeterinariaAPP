import { test } from 'node:test';
import assert from 'node:assert/strict';
import { popoverAside, popoverLift, popoverShift, popoverSide } from '../../src/renderer/js/shared/popover.js';

test('popoverShift deja el desplegable alineado con el campo cuando cabe', () => {
  assert.equal(popoverShift({ anchorLeft: 300, popupWidth: 304, viewportWidth: 1440, gap: 16 }), 0);
  assert.equal(popoverShift({ anchorLeft: 16, popupWidth: 288, viewportWidth: 320, gap: 16 }), 0);
});

test('popoverShift corre el desplegable a la izquierda si se sale por la derecha', () => {
  // Campo de un modal a 320 px: empieza en 40 y el calendario mide 288.
  assert.equal(popoverShift({ anchorLeft: 40, popupWidth: 288, viewportWidth: 320, gap: 16 }), -24);
  assert.equal(popoverShift({ anchorLeft: 1200, popupWidth: 304, viewportWidth: 1280, gap: 16 }), -240);
});

test('popoverShift nunca deja el desplegable a menos del margen del borde izquierdo', () => {
  assert.equal(popoverShift({ anchorLeft: 40, popupWidth: 400, viewportWidth: 320, gap: 16 }), -24);
  assert.equal(popoverShift({ anchorLeft: 4, popupWidth: 100, viewportWidth: 320, gap: 16 }), 12);
});

test('popoverShift acepta medidas con decimales', () => {
  assert.equal(popoverShift({ anchorLeft: 40.5, popupWidth: 288, viewportWidth: 320, gap: 16 }), -24.5);
});

test('popoverSide abre hacia abajo cuando cabe', () => {
  assert.equal(popoverSide({ anchorTop: 100, anchorBottom: 144, popupHeight: 222, viewportHeight: 800, gap: 16 }), 'bottom');
  // Justo en el límite: 800 - 16 - 562 = 222.
  assert.equal(popoverSide({ anchorTop: 518, anchorBottom: 562, popupHeight: 222, viewportHeight: 800, gap: 16 }), 'bottom');
});

test('popoverSide abre hacia arriba si debajo no cabe y arriba sí (select Por página al pie)', () => {
  assert.equal(popoverSide({ anchorTop: 708, anchorBottom: 752, popupHeight: 142, viewportHeight: 800, gap: 16 }), 'top');
  assert.equal(popoverSide({ anchorTop: 518.5, anchorBottom: 562.5, popupHeight: 222, viewportHeight: 800, gap: 16 }), 'top');
});

test('popoverSide sigue hacia abajo si tampoco cabe arriba', () => {
  assert.equal(popoverSide({ anchorTop: 200, anchorBottom: 244, popupHeight: 398, viewportHeight: 420, gap: 16 }), 'bottom');
});

test('popoverSide dentro de un modal mide el lugar hasta los bordes del modal, no de la pantalla', () => {
  const field = { anchorTop: 450, anchorBottom: 494, popupHeight: 399, viewportHeight: 900, gap: 16 };
  // En la pantalla cabe arriba; en un modal que empieza en 100, no.
  assert.equal(popoverSide(field), 'top');
  assert.equal(popoverSide({ ...field, boundsTop: 100, boundsBottom: 900 }), 'bottom');
  // En la pantalla cabe abajo; en un modal que termina en 587, no, y arriba sí.
  const low = { anchorTop: 420, anchorBottom: 464, popupHeight: 380, viewportHeight: 900, gap: 16 };
  assert.equal(popoverSide(low), 'bottom');
  assert.equal(popoverSide({ ...low, boundsTop: 20, boundsBottom: 587 }), 'top');
});

test('popoverLift sube el desplegable lo justo para que no pase del borde de abajo', () => {
  assert.equal(popoverLift({ popupTop: 313, popupBottom: 708, boundsTop: 32, boundsBottom: 587, gap: 16 }), -137);
  assert.equal(popoverLift({ popupTop: 100, popupBottom: 300, boundsTop: 32, boundsBottom: 587, gap: 16 }), 0);
  assert.equal(popoverLift({ popupTop: 100.5, popupBottom: 600.5, boundsTop: 32, boundsBottom: 587, gap: 16 }), -29.5);
});

test('popoverLift nunca lo sube más allá del borde de arriba: si no cabe, se ve su encabezado', () => {
  assert.equal(popoverLift({ popupTop: 300, popupBottom: 700, boundsTop: 32, boundsBottom: 400, gap: 16 }), -252);
});

test('popoverAside lo pone a la derecha del campo, si no a la izquierda, y null si no hay lugar', () => {
  const base = { popupWidth: 304, boundsLeft: 320, boundsRight: 960, gap: 16, offset: 4 };
  assert.equal(popoverAside({ ...base, anchorLeft: 344, anchorRight: 632 }), 292);
  assert.equal(popoverAside({ ...base, anchorLeft: 648, anchorRight: 936 }), -308);
  assert.equal(popoverAside({ ...base, anchorLeft: 40, anchorRight: 350, boundsLeft: 16, boundsRight: 374 }), null);
});
