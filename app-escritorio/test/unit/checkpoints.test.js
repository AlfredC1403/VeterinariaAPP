import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { AUTOCHECKPOINT_PAGES, startBackgroundCheckpoints } from '../../src/main/db/checkpoints.js';

function fakeDb() {
  const pragmas = [];
  return { open: true, pragmas, pragma: (sql) => pragmas.push(sql) };
}

function fakeWorker() {
  const worker = new EventEmitter();
  worker.sent = [];
  worker.postMessage = (message) => {
    worker.sent.push(message);
    if (message === 'stop') setImmediate(() => worker.emit('exit', 0));
  };
  return worker;
}

function start(overrides = {}) {
  const db = fakeDb();
  const worker = fakeWorker();
  const logged = [];
  const created = [];
  const checkpoints = startBackgroundCheckpoints({
    db,
    file: 'base.db',
    intervalMs: 50,
    logError: (entry) => logged.push(entry),
    createWorker: (file, intervalMs) => {
      created.push({ file, intervalMs });
      return worker;
    },
    ...overrides,
  });
  return { db, worker, logged, created, checkpoints };
}

test('quita el checkpoint automático y abre el hilo con la base y el intervalo', () => {
  const { db, created } = start();
  assert.deepEqual(created, [{ file: 'base.db', intervalMs: 50 }]);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0']);
});

test('al detenerlo espera al hilo y devuelve el checkpoint automático, sin línea en el log', async () => {
  const { db, worker, logged, checkpoints } = start();
  await Promise.all([checkpoints.stop(), checkpoints.stop()]);
  assert.deepEqual(worker.sent, ['stop']);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0', `wal_autocheckpoint = ${AUTOCHECKPOINT_PAGES}`]);
  assert.deepEqual(logged, []);
});

test('si el hilo falla, deja la línea en el log una vez y vuelve al checkpoint automático', async () => {
  const { db, worker, logged, checkpoints } = start();
  worker.emit('error', new Error('no abrió la base'));
  worker.emit('exit', 1);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0', `wal_autocheckpoint = ${AUTOCHECKPOINT_PAGES}`]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].screen, 'checkpoint de la base');
  assert.equal(logged[0].error.message, 'no abrió la base');
  await checkpoints.stop();
  assert.equal(db.pragmas.length, 2);
});

test('si el hilo termina solo, deja la línea en el log y vuelve al checkpoint automático', () => {
  const { db, worker, logged } = start();
  worker.emit('exit', 1);
  assert.equal(db.pragmas.at(-1), `wal_autocheckpoint = ${AUTOCHECKPOINT_PAGES}`);
  assert.match(logged[0].error.message, /código 1/);
});

test('un checkpoint que falla en el hilo va al log y el hilo sigue', () => {
  const { db, worker, logged } = start();
  worker.emit('message', { error: 'database is locked' });
  assert.equal(logged[0].error.message, 'database is locked');
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0']);
});

test('si el hilo no se puede crear, la base sigue con el checkpoint automático', () => {
  const db = fakeDb();
  assert.throws(
    () =>
      startBackgroundCheckpoints({
        db,
        file: 'base.db',
        createWorker: () => {
          throw new Error('sin hilos');
        },
      }),
    /sin hilos/,
  );
  assert.deepEqual(db.pragmas, []);
});

test('con la base ya cerrada no toca el checkpoint automático', async () => {
  const { db, checkpoints } = start();
  db.open = false;
  await checkpoints.stop();
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0']);
});
