import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CHECKPOINT_SCREEN, createCheckpointRound, startBackgroundCheckpoints } from '../../src/main/db/checkpoints.js';

const PREVIOUS = 'wal_autocheckpoint = 500';

function fakeDb({ fail } = {}) {
  const pragmas = [];
  return {
    open: true,
    pragmas,
    pragma: (sql) => {
      if (sql === 'wal_autocheckpoint') return 500;
      if (fail?.(sql)) throw new Error(`falló ${sql}`);
      pragmas.push(sql);
    },
  };
}

function fakeWorker() {
  const worker = new EventEmitter();
  worker.sent = [];
  worker.calls = [];
  worker.ref = () => worker.calls.push('ref');
  worker.unref = () => worker.calls.push('unref');
  worker.terminate = () => worker.calls.push('terminate');
  worker.postMessage = (message) => {
    worker.sent.push(message);
    if (message === 'stop') setImmediate(() => worker.emit('exit', 0));
  };
  return worker;
}

function start({ db = fakeDb(), ...overrides } = {}) {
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

test('quita el checkpoint automático y abre el hilo con la base y el intervalo, sin sujetar el proceso', () => {
  const { db, worker, created } = start();
  assert.deepEqual(created, [{ file: 'base.db', intervalMs: 50 }]);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0']);
  assert.deepEqual(worker.calls, ['unref']);
});

test('al detenerlo espera al hilo y devuelve el checkpoint automático que tenía la base, sin línea en el log', async () => {
  const { db, worker, logged, checkpoints } = start();
  await Promise.all([checkpoints.stop(), checkpoints.stop()]);
  assert.deepEqual(worker.sent, ['stop']);
  assert.deepEqual(worker.calls, ['unref', 'ref']);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0', PREVIOUS]);
  assert.deepEqual(logged, []);
});

test('si el hilo falla, deja la línea en el log una vez y vuelve al checkpoint automático', async () => {
  const { db, worker, logged, checkpoints } = start();
  worker.emit('error', new Error('no abrió la base'));
  worker.emit('exit', 1);
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0', PREVIOUS]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].screen, CHECKPOINT_SCREEN);
  assert.equal(logged[0].error.message, 'no abrió la base');
  await checkpoints.stop();
  assert.equal(db.pragmas.length, 2);
});

test('si el hilo termina solo, deja la línea en el log y vuelve al checkpoint automático', () => {
  const { db, worker, logged } = start();
  worker.emit('exit', 1);
  assert.equal(db.pragmas.at(-1), PREVIOUS);
  assert.match(logged[0].error.message, /código 1/);
});

test('si no se puede devolver el checkpoint automático, va al log sin lanzar desde el evento del hilo', () => {
  const db = fakeDb({ fail: (sql) => sql === PREVIOUS });
  const { worker, logged } = start({ db });
  assert.doesNotThrow(() => worker.emit('error', new Error('se cayó el hilo')));
  assert.deepEqual(
    logged.map((entry) => entry.error.message),
    ['se cayó el hilo', `falló ${PREVIOUS}`],
  );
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

test('si no se puede quitar el checkpoint automático, cierra el hilo y lanza el error', () => {
  const worker = fakeWorker();
  const db = fakeDb({ fail: (sql) => sql === 'wal_autocheckpoint = 0' });
  assert.throws(() => startBackgroundCheckpoints({ db, file: 'base.db', createWorker: () => worker }), /falló/);
  assert.deepEqual(worker.calls, ['terminate']);
});

test('con la base ya cerrada no toca el checkpoint automático', async () => {
  const { db, checkpoints } = start();
  db.open = false;
  await checkpoints.stop();
  assert.deepEqual(db.pragmas, ['wal_autocheckpoint = 0']);
});

function round({ results, maxFailures = 3, walWarnPages = 100 }) {
  const reported = [];
  const queue = [...results];
  const run = createCheckpointRound({
    checkpoint: () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    report: (message) => reported.push(message),
    maxFailures,
    walWarnPages,
  });
  return { run, reported };
}

const done = { busy: 0, log: 10, checkpointed: 10 };

test('un error que se repite en cada vuelta va al log una vez, y otra vez si vuelve después de un checkpoint bueno', () => {
  const locked = new Error('disk I/O error');
  const { run, reported } = round({ results: [locked, locked, done, locked], maxFailures: 10 });
  for (let i = 0; i < 4; i++) run();
  assert.deepEqual(reported, ['disk I/O error', 'disk I/O error']);
});

test('un error distinto va al log aunque el anterior no se haya resuelto', () => {
  const { run, reported } = round({ results: [new Error('uno'), new Error('dos')], maxFailures: 10 });
  run();
  run();
  assert.deepEqual(reported, ['uno', 'dos']);
});

test('después de varios fallos seguidos la vuelta lanza para que el hilo termine', () => {
  const failure = new Error('disk I/O error');
  const { run } = round({ results: [failure, failure, done, failure, failure, failure], maxFailures: 3 });
  run();
  run();
  run();
  run();
  run();
  assert.throws(run, /El checkpoint falló 3 veces seguidas: disk I\/O error/);
});

test('un WAL que no se vacía deja una línea en el log, una vez hasta que vuelva a bajar', () => {
  const big = { busy: 1, log: 150, checkpointed: 40 };
  const { run, reported } = round({ results: [done, big, big, done, big] });
  for (let i = 0; i < 5; i++) run();
  const line = 'El WAL tiene 150 páginas y el checkpoint pasó 40 al archivo principal';
  assert.deepEqual(reported, [line, line]);
});
