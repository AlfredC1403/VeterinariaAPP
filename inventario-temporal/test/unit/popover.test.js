import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lengthToPx, popoverShift } from '../../public/js/shared/popover.js';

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

test('lengthToPx convierte rem y px', () => {
  assert.equal(lengthToPx('1rem', 16), 16);
  assert.equal(lengthToPx(' 1.5rem', 20), 30);
  assert.equal(lengthToPx('12px', 16), 12);
  assert.equal(lengthToPx('', 16), 0);
  assert.equal(lengthToPx(undefined, 16), 0);
});
