import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { SLOW_READ_FAILED_SCREEN, SLOW_READ_SCREEN, createAppFileHandler, probeThreadPool } from '../../src/main/app-protocol.js';

const ROOT = path.resolve('renderer-de-prueba');

// Temporizador manual: fire() ejecuta lo programado y que no se canceló.
function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    setTimer: (fn) => {
      next += 1;
      pending.set(next, fn);
      return next;
    },
    clearTimer: (id) => pending.delete(id),
    fire: () => {
      const fns = [...pending.values()];
      pending.clear();
      for (const fn of fns) fn();
    },
    count: () => pending.size,
  };
}

function setup(overrides = {}) {
  const logs = [];
  const timers = manualTimers();
  let clock = 0;
  const handle = createAppFileHandler({
    rendererDir: ROOT,
    logError: (entry) => logs.push(entry),
    probe: async () => 'no contesta en 2000 ms',
    resources: () => 'FSReqPromise x4',
    threadPoolSize: '4',
    now: () => clock,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    ...overrides,
  });
  return { handle, logs, timers, advance: (ms) => (clock += ms) };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('sirve el archivo con su tipo y la política de contenido, y no anota nada si la lectura termina a tiempo', async () => {
  const { handle, logs, timers } = setup({ readFile: async () => Buffer.from('export {};') });
  const response = await handle({ url: 'app://local/js/app.js' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(await response.text(), 'export {};');
  assert.equal(timers.count(), 0);
  assert.deepEqual(logs, []);
});

test('una ruta fuera de la app o un archivo que no se puede leer da 404', async () => {
  const { handle } = setup({
    readFile: async () => {
      throw Object.assign(new Error('no existe'), { code: 'ENOENT' });
    },
  });
  assert.equal((await handle({ url: 'app://otro/index.html' })).status, 404);
  assert.equal((await handle({ url: 'app://local/js/falta.js' })).status, 404);
});

test('una ruta que intenta salir de la carpeta de pantallas da 404 y nunca lee fuera de ella', async () => {
  const read = [];
  const { handle } = setup({
    readFile: async (file) => {
      read.push(file);
      throw Object.assign(new Error('no existe'), { code: 'ENOENT' });
    },
  });
  // URL ya convierte ../ y %2e%2e en una ruta dentro de la carpeta; con la barra codificada no se llega a leer.
  const inside = ['app://local/../main/main.js', 'app://local/%2e%2e/main/main.js', 'app://local/js/%2E%2E/%2E%2E/main/main.js'];
  const escaping = ['app://local/js/..%2f..%2fmain%2fmain.js', 'app://local/%2e%2e%2fmain%2fmain.js'];
  for (const url of [...inside, ...escaping]) assert.equal((await handle({ url })).status, 404, url);
  assert.deepEqual(
    read,
    inside.map(() => path.join(ROOT, 'main', 'main.js')),
  );
});

test('las lecturas sin terminar se cuentan al vencer el límite, no después de la comprobación', async () => {
  let release;
  let answerProbe;
  const { handle, logs, timers } = setup({
    readFile: () => new Promise((resolve) => (release = () => resolve(Buffer.from('x')))),
    probe: () => new Promise((resolve) => (answerProbe = resolve)),
  });
  const pending = handle({ url: 'app://local/index.html' });
  timers.fire();
  release();
  assert.equal((await pending).status, 200);
  answerProbe('contesta en 1500 ms');
  await flush();
  assert.match(logs[0].error.message, /Lecturas sin terminar: 1\./);
});

test('una lectura que pasa del límite se anota con las lecturas abiertas, el grupo de hilos y lo pendiente, y sigue esperando', async () => {
  const releases = [];
  const { handle, logs, timers, advance } = setup({
    readFile: () => new Promise((resolve) => releases.push(() => resolve(Buffer.from('x')))),
  });
  const first = handle({ url: 'app://local/js/shared/text.js' });
  const second = handle({ url: 'app://local/js/shared/scaled.js' });
  timers.fire();
  await flush();
  assert.equal(logs.length, 1, 'una línea por minuto aunque haya varias lecturas trabadas');
  assert.equal(logs[0].screen, SLOW_READ_SCREEN);
  assert.equal(
    logs[0].error.message,
    `La lectura de ${path.join('js', 'shared', 'text.js')} lleva más de 5000 ms. Lecturas sin terminar: 2. ` +
      'Grupo de hilos (4): no contesta en 2000 ms. Pendientes del proceso: FSReqPromise x4.',
  );
  // La petición no se corta: si la lectura termina tarde, la pantalla carga igual.
  releases.forEach((release) => release());
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);

  advance(60_000);
  const third = handle({ url: 'app://local/index.html' });
  timers.fire();
  await flush();
  assert.equal(logs.length, 2);
  assert.match(logs[1].error.message, /^La lectura de index\.html .* Lecturas sin terminar: 1\./);
  releases.at(-1)();
  await third;
});

test('si la comprobación falla, el error también va al log', async () => {
  const { handle, logs, timers } = setup({
    readFile: () => new Promise(() => {}),
    probe: async () => {
      throw new Error('sin stat');
    },
  });
  handle({ url: 'app://local/index.html' });
  timers.fire();
  await flush();
  assert.deepEqual(
    logs.map((entry) => [entry.screen, entry.error.message]),
    [[SLOW_READ_FAILED_SCREEN, 'sin stat']],
  );
});

test('el grupo de hilos contesta, contesta con error o no contesta dentro del límite', async () => {
  let clock = 0;
  const now = () => clock;
  assert.equal(
    await probeThreadPool({
      dir: ROOT,
      now,
      stat: async () => {
        clock = 3;
      },
    }),
    'contesta en 3 ms',
  );
  assert.equal(
    await probeThreadPool({
      dir: ROOT,
      stat: async () => {
        throw Object.assign(new Error('x'), { code: 'ENOENT' });
      },
    }),
    'contesta con error ENOENT',
  );
  assert.equal(await probeThreadPool({ dir: ROOT, limitMs: 5, stat: () => new Promise(() => {}) }), 'no contesta en 5 ms');
});

test('stop cancela los avisos pendientes y no anota la comprobación que vuelve después', async () => {
  let answerProbe;
  const { handle, logs, timers } = setup({
    readFile: () => new Promise(() => {}),
    probe: () => new Promise((resolve) => (answerProbe = resolve)),
  });
  handle({ url: 'app://local/index.html' });
  timers.fire();
  handle({ url: 'app://local/js/app.js' });
  handle.stop();
  assert.equal(timers.count(), 0);
  answerProbe('contesta en 10 ms');
  await flush();
  assert.deepEqual(logs, []);
});

test('tras stop, una comprobación que falla tampoco se anota', async () => {
  let failProbe;
  const { handle, logs, timers } = setup({
    readFile: () => new Promise(() => {}),
    probe: () => new Promise((_resolve, reject) => (failProbe = reject)),
  });
  handle({ url: 'app://local/index.html' });
  timers.fire();
  handle.stop();
  failProbe(new Error('The database connection is not open'));
  await flush();
  assert.deepEqual(logs, []);
});
