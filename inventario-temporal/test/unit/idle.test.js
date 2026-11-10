import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idleExpired } from '../../public/js/shared/idle.js';

test('la sesión sin conexión vence al pasar los minutos de inactividad, no antes', () => {
  const now = Date.parse('2026-11-10T18:00:00.000Z');
  assert.equal(idleExpired(now - 30 * 60_000, 30, now), false);
  assert.equal(idleExpired(now - 30 * 60_000 - 1, 30, now), true);
  assert.equal(idleExpired(now - 5 * 60_000, 30, now), false);
});

test('sin hora de último uso o sin minutos configurados, la sesión sin conexión se toma como vencida', () => {
  const now = Date.now();
  for (const last of [null, undefined, NaN, '2026-11-10']) assert.equal(idleExpired(last, 30, now), true, String(last));
  for (const minutes of [undefined, 0, -1]) assert.equal(idleExpired(now, minutes, now), true, String(minutes));
});
