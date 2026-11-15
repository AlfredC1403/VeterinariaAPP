import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReloadLimit } from '../../src/main/reload-limit.js';

test('recarga la pantalla caída hasta el límite y vuelve a permitirlo cuando pasa el tiempo', () => {
  let clock = 0;
  const allowReload = createReloadLimit({ max: 3, windowMs: 60_000, now: () => clock });
  assert.equal(allowReload(), true);
  clock = 10_000;
  assert.equal(allowReload(), true);
  clock = 20_000;
  assert.equal(allowReload(), true);
  clock = 30_000;
  assert.equal(allowReload(), false);
  // La primera caída ya quedó fuera de la ventana de un minuto.
  clock = 60_000;
  assert.equal(allowReload(), true);
  assert.equal(allowReload(), false);
});

test('una caída aislada después de mucho tiempo se recarga', () => {
  let clock = 0;
  const allowReload = createReloadLimit({ max: 1, windowMs: 1000, now: () => clock });
  assert.equal(allowReload(), true);
  assert.equal(allowReload(), false);
  clock = 5000;
  assert.equal(allowReload(), true);
});
