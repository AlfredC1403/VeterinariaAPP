import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeResources } from '../../src/main/process-state.js';

test('los pendientes del proceso se cuentan por tipo', () => {
  assert.equal(activeResources(['FSReqPromise', 'Timeout', 'FSReqPromise']), 'FSReqPromise x2, Timeout x1');
  assert.equal(activeResources([]), 'ninguno');
  assert.equal(typeof activeResources(), 'string');
});
