import { test } from 'node:test';
import assert from 'node:assert/strict';
import { popoverShift, popoverSide } from '../../public/js/shared/popover.js';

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
