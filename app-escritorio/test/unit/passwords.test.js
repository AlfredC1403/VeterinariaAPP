import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from '../../src/renderer/js/shared/passwords.js';

test('las reglas de la clave dicen cómo corregirla, o nada si sirve', () => {
  assert.equal(passwordProblem(undefined), 'Ingresar la clave.');
  assert.equal(passwordProblem(''), 'Ingresar la clave.');
  assert.equal(passwordProblem(' '.repeat(PASSWORD_MIN)), 'La clave tiene que tener letras, números o signos, no solo espacios.');
  assert.equal(passwordProblem('\t \n'), 'La clave tiene que tener letras, números o signos, no solo espacios.');
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MIN - 1)), 'La clave tiene que tener al menos 8 caracteres.');
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MAX + 1)), 'La clave admite hasta 128 caracteres.');
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MIN)), '');
  assert.equal(passwordProblem(' clave con espacios '), '');
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MAX)), '');
});
