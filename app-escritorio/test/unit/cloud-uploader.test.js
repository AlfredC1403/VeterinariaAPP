import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { sleep } from '../../src/main/cloud-backup/uploader.js';

test('cada espera quita su aviso de cancelación al terminar, y cancelar corta la espera', async () => {
  const controller = new AbortController();
  for (let i = 0; i < 50; i += 1) await sleep(0, controller.signal);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  const waiting = sleep(60_000, controller.signal);
  controller.abort(new Error('detenido'));
  await assert.rejects(waiting, /detenido/);
  await assert.rejects(sleep(0, controller.signal), /detenido/);
  await sleep(0);
});
