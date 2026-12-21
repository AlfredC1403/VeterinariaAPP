import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterFirstLoad } from '../../src/main/after-load.js';

function fakeTimers() {
  const timers = { pending: null, cleared: 0 };
  timers.set = (fn) => (timers.pending = fn);
  timers.clear = () => (timers.cleared += 1);
  return timers;
}

for (const event of ['did-finish-load', 'did-fail-load']) {
  test(`empieza una sola vez con ${event} y no queda escuchando`, () => {
    const contents = new EventEmitter();
    const timers = fakeTimers();
    let started = 0;
    afterFirstLoad(contents, () => (started += 1), { setTimer: timers.set, clearTimer: timers.clear });
    assert.equal(started, 0);
    contents.emit(event);
    contents.emit('did-finish-load');
    timers.pending();
    assert.equal(started, 1);
    assert.equal(timers.cleared, 1);
    assert.equal(contents.listenerCount('did-finish-load') + contents.listenerCount('did-fail-load'), 0);
  });
}

test('si la ventana no avisa, empieza al pasar el tiempo de respaldo', () => {
  const contents = new EventEmitter();
  const timers = fakeTimers();
  let started = 0;
  afterFirstLoad(contents, () => (started += 1), { setTimer: timers.set, clearTimer: timers.clear });
  timers.pending();
  contents.emit('did-finish-load');
  assert.equal(started, 1);
  assert.equal(contents.listenerCount('did-finish-load'), 0);
});

test('cancelar antes de cargar no la empieza nunca', () => {
  const contents = new EventEmitter();
  const timers = fakeTimers();
  let started = 0;
  const pending = afterFirstLoad(contents, () => (started += 1), { setTimer: timers.set, clearTimer: timers.clear });
  pending.cancel();
  contents.emit('did-finish-load');
  timers.pending();
  assert.equal(started, 0);
  assert.equal(timers.cleared, 1);
});
