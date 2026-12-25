import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleWithin } from '../../src/main/shutdown.js';

test('espera a todas las tareas, aunque alguna falle, y quita el tope', async () => {
  let cleared = 0;
  const order = [];
  const slow = new Promise((resolve) => setTimeout(() => resolve(order.push('lenta')), 20));
  const failing = Promise.reject(new Error('falló'));
  const result = await settleWithin([slow, failing, null, undefined], 1000, {
    setTimer: setTimeout,
    clearTimer: (timer) => {
      cleared += 1;
      clearTimeout(timer);
    },
  });
  assert.equal(result, 'done');
  assert.deepEqual(order, ['lenta']);
  assert.equal(cleared, 1);
});

test('con una tarea que no termina, sigue al llegar al tope', async () => {
  const result = await settleWithin([new Promise(() => {})], 10);
  assert.equal(result, 'limit');
});

test('sin tareas sigue enseguida', async () => {
  assert.equal(await settleWithin([], 1000), 'done');
});
