import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchEventLoop } from '../../src/main/event-loop-watch.js';

function setup(overrides = {}) {
  const logs = [];
  let clock = 0;
  let tick = null;
  let cleared = false;
  const watch = watchEventLoop({
    logError: (entry) => logs.push(entry),
    thresholdMs: 2000,
    intervalMs: 500,
    logEveryMs: 60_000,
    now: () => clock,
    resources: () => 'Timeout x2',
    setTimer: (fn) => {
      tick = fn;
      return { unref() {} };
    },
    clearTimer: () => (cleared = true),
    ...overrides,
  });
  // Avanza el reloj y corre la revisión, como si el intervalo llegara tarde por ms.
  const after = (ms) => {
    clock += ms;
    tick();
  };
  return { watch, logs, after, advance: (ms) => (clock += ms), cleared: () => cleared };
}

test('un intervalo que llega a tiempo o con poco atraso no anota nada', () => {
  const { logs, after } = setup();
  after(500);
  after(2500);
  assert.deepEqual(logs, []);
});

test('una detención de más de 2 s se anota con su duración, el último pedido y lo pendiente', () => {
  const { watch, logs, after, advance } = setup();
  watch.track('session.status', () => advance(15_000));
  after(500);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].source, 'main');
  assert.equal(logs[0].screen, 'proceso principal');
  assert.equal(
    logs[0].error.message,
    'El proceso principal estuvo detenido 15000 ms. Último pedido de la pantalla: session.status, que tardó 15000 ms y ' +
      'terminó hace 500 ms. Pendientes del proceso: Timeout x2.',
  );
});

test('sin pedidos todavía dice ninguno, y track devuelve el resultado del pedido', () => {
  const { watch, logs, after } = setup();
  after(3000);
  assert.match(logs[0].error.message, /detenido 2500 ms\. Último pedido de la pantalla: ninguno\./);
  assert.equal(
    watch.track('app.info', () => 'respuesta'),
    'respuesta',
  );
});

test('track anota el pedido aunque falle y deja pasar el error', () => {
  const { watch, logs, after, advance } = setup();
  assert.throws(
    () =>
      watch.track('sales.register', () => {
        advance(3000);
        throw new Error('database is locked');
      }),
    /database is locked/,
  );
  after(500);
  assert.match(logs[0].error.message, /sales\.register, que tardó 3000 ms/);
});

test('anota una línea por minuto como mucho', () => {
  const { logs, after } = setup();
  after(5000);
  after(5000);
  assert.equal(logs.length, 1);
  after(60_000);
  assert.equal(logs.length, 2);
});

test('con la computadora suspendida no anota la pausa, y vuelve a medir al despertar', () => {
  const { watch, logs, after } = setup();
  watch.pause();
  after(3_600_000);
  watch.resume();
  after(500);
  assert.deepEqual(logs, []);
  after(4000);
  assert.equal(logs.length, 1);
});

test('un salto de más de 5 min no se anota aunque no haya llegado suspend', () => {
  const { logs, after } = setup();
  after(300_501);
  after(4000);
  assert.equal(logs.length, 1);
  assert.match(logs[0].error.message, /detenido 3500 ms/);
});

test('si llega suspend sin resume, vuelve a medir después del salto grande', () => {
  const { watch, logs, after } = setup();
  watch.pause();
  after(3_600_000);
  after(4000);
  assert.equal(logs.length, 1);
});

test('stop detiene el intervalo', () => {
  const { watch, cleared } = setup();
  watch.stop();
  assert.equal(cleared(), true);
});

test('con temporizadores reales detecta un bucle que bloquea el proceso', async () => {
  const logs = [];
  // Sin límite por minuto: con el runner cargado puede anotarse antes otra detención y no debe tapar esta.
  const watch = watchEventLoop({ logError: (entry) => logs.push(entry), thresholdMs: 100, intervalMs: 20, logEveryMs: 0 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 50));
    watch.track('reports.get', () => {
      const until = Date.now() + 300;
      while (Date.now() < until);
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    watch.stop();
  }
  assert.ok(
    logs.some((entry) => /Último pedido de la pantalla: reports\.get, que tardó \d+ ms/.test(entry.error.message)),
    logs.map((entry) => entry.error.message).join(' / '),
  );
});
