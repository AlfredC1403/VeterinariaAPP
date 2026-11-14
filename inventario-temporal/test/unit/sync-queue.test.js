import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SERVER_FAILURES,
  QUEUE_STATUS,
  classifyFailure,
  createSyncQueue,
  failureMessage,
  isRetryable,
  pendingStockChange,
  queueCounts,
  syncStatusLabel,
  waitingByUser,
} from '../../public/js/shared/sync-queue.js';

function memoryStore() {
  const items = new Map();
  return {
    items,
    all: async () => [...items.values()].map((item) => structuredClone(item)),
    put: async (item) => void items.set(item.id, structuredClone(item)),
    delete: async (id) => void items.delete(id),
  };
}

const httpError = (status, message, fields = null) => Object.assign(new Error(message), { status, fields });
const offlineError = () => Object.assign(new Error('Sin conexión'), { offline: true, status: 0 });

let counter = 0;
function operation(overrides = {}) {
  counter += 1;
  return {
    id: `op-${counter}`,
    kind: 'output',
    branchId: 'b1',
    userId: 'u1',
    body: { branchId: 'b1', productId: 'p1', quantity: '1', reason: 'Venta' },
    summary: { productName: 'Vacuna', unit: 'dosis', quantity: 1000 },
    recordedAt: `2026-11-10T15:00:0${counter % 10}.000Z`,
    ...overrides,
  };
}

// `responses` asigna a cada id lo que contesta el servidor: undefined es 201, un Error se lanza.
function setup(responses = {}, { store = memoryStore(), sent = [], ...options } = {}) {
  const queue = createSyncQueue({
    store,
    ...options,
    send: async (item) => {
      sent.push(item.id);
      await new Promise((resolve) => setTimeout(resolve, 1));
      const response = typeof responses[item.id] === 'function' ? responses[item.id]() : responses[item.id];
      if (response instanceof Error) throw response;
      return response ?? { id: item.id, duplicate: false };
    },
  });
  return { store, sent, queue };
}

// Lo que en el navegador hacen navigator.locks y BroadcastChannel entre pestañas.
function sharedLock() {
  let tail = Promise.resolve();
  return (work) => {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  };
}

function sharedChannel() {
  const members = new Set();
  return () => {
    const handlers = new Set();
    const member = {
      postMessage: (data) => members.forEach((other) => other !== member && other.handlers.forEach((handler) => handler({ data }))),
      addEventListener: (_, handler) => handlers.add(handler),
      handlers,
    };
    members.add(member);
    return member;
  };
}

describe('cola de operaciones sin conexión', () => {
  test('guarda el id de la operación, la hora real dentro del cuerpo y queda pendiente', async () => {
    const { queue, store } = setup();
    const item = await queue.add(operation({ id: 'a', recordedAt: '2026-11-10T14:00:00.000Z' }));
    assert.equal(item.status, QUEUE_STATUS.pending);
    assert.equal(item.error, null);
    assert.equal(item.body.id, 'a');
    assert.equal(item.body.occurredAt, '2026-11-10T14:00:00.000Z');
    assert.equal(store.items.size, 1);
  });

  test('conserva la fecha de la operación elegida y la envía tal cual', async () => {
    const { queue, store } = setup();
    const body = { branchId: 'b1', productId: 'p1', quantity: '1.5', reason: 'Venta', operationDate: '2026-11-08' };
    await queue.add(operation({ id: 'a', body, recordedAt: '2026-11-10T14:00:00.000Z' }));
    const bodies = [];
    const sender = createSyncQueue({ store, send: async (item) => void bodies.push(item.body) });
    await sender.sync('u1');
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].operationDate, '2026-11-08');
    assert.equal(bodies[0].occurredAt, '2026-11-10T14:00:00.000Z');
  });

  test('agregar dos veces el mismo id no duplica la operación', async () => {
    const { queue, store } = setup();
    await queue.add(operation({ id: 'a' }));
    await queue.add(operation({ id: 'a' }));
    assert.equal(store.items.size, 1);
  });

  test('solo acepta entradas y salidas', async () => {
    const { queue } = setup();
    await assert.rejects(queue.add(operation({ kind: 'void' })), /sin cola/);
  });

  test('envía en el orden en que se registraron, de uno en uno, y quita las aceptadas', async () => {
    const { queue, sent, store } = setup();
    for (const id of ['c', 'a', 'b']) await queue.add(operation({ id }));
    const result = await queue.sync('u1');
    assert.deepEqual(sent, ['c', 'a', 'b']);
    assert.deepEqual(result, { status: 'done', sent: 3, failed: 0 });
    assert.equal(store.items.size, 0);
  });

  test('una respuesta de duplicado (200) también se quita de la cola', async () => {
    const { queue, store } = setup({ a: { id: 'a', duplicate: true } });
    await queue.add(operation({ id: 'a' }));
    assert.equal((await queue.sync('u1')).sent, 1);
    assert.equal(store.items.size, 0);
  });

  test('422, 404 y 409 quedan con error y el mensaje del servidor, y se sigue con las demás', async () => {
    const { queue, sent } = setup({
      a: httpError(422, 'Revisar los campos marcados.', { quantity: 'No hay suficiente existencia. Disponible: 2 dosis.' }),
      b: httpError(404, 'La sucursal no existe.'),
      c: httpError(409, 'Esta operación ya se registró.'),
    });
    for (const id of ['a', 'b', 'c', 'd']) await queue.add(operation({ id }));
    const result = await queue.sync('u1');
    assert.deepEqual(sent, ['a', 'b', 'c', 'd']);
    assert.deepEqual(result, { status: 'done', sent: 1, failed: 3 });
    const items = await queue.list();
    assert.deepEqual(
      items.map((i) => [i.id, i.status, i.error]),
      [
        ['a', 'error', 'No hay suficiente existencia. Disponible: 2 dosis.'],
        ['b', 'error', 'La sucursal no existe.'],
        ['c', 'error', 'Esta operación ya se registró.'],
      ],
    );
  });

  test('una con error no se vuelve a enviar hasta que se reintenta', async () => {
    let attempts = 0;
    const { queue, sent } = setup({
      a: () => (++attempts === 1 ? httpError(422, 'x', { quantity: 'No hay suficiente existencia.' }) : undefined),
    });
    await queue.add(operation({ id: 'a' }));
    await queue.sync('u1');
    await queue.sync('u1');
    assert.deepEqual(sent, ['a']);
    assert.equal(await queue.retry('a'), true);
    assert.equal((await queue.list())[0].status, 'pending');
    assert.equal((await queue.sync('u1')).sent, 1);
    assert.deepEqual(await queue.list(), []);
  });

  test('sin conexión o con error 5xx se detiene y deja todo pendiente para después', async () => {
    for (const failure of [offlineError(), httpError(502, 'Bad gateway'), httpError(500, 'x'), httpError(0, 'x')]) {
      const { queue, sent } = setup({ b: failure });
      for (const id of ['a', 'b', 'c']) await queue.add(operation({ id }));
      const result = await queue.sync('u1');
      assert.deepEqual(result, { status: 'offline', sent: 1, failed: 0 });
      assert.deepEqual(sent, ['a', 'b']);
      assert.deepEqual(
        (await queue.list()).map((i) => [i.id, i.status]),
        [
          ['b', 'pending'],
          ['c', 'pending'],
        ],
      );
    }
  });

  test('un 401 pausa la cola hasta que el usuario vuelve a entrar', async () => {
    let expired = true;
    const { queue, sent } = setup({ a: () => (expired ? httpError(401, 'La sesión terminó.') : undefined) });
    await queue.add(operation({ id: 'a' }));
    await queue.add(operation({ id: 'b' }));
    assert.equal((await queue.sync('u1')).status, 'paused');
    assert.equal((await queue.sync('u1')).status, 'paused');
    assert.deepEqual(sent, ['a']);
    expired = false;
    queue.resume();
    assert.deepEqual(await queue.sync('u1'), { status: 'done', sent: 2, failed: 0 });
    assert.deepEqual(sent, ['a', 'a', 'b']);
  });

  test('solo sube lo del usuario con sesión; lo de otro usuario espera y se cuenta aparte', async () => {
    const { queue, sent } = setup();
    await queue.add(operation({ id: 'mine', userId: 'u1' }));
    await queue.add(operation({ id: 'other', userId: 'u2' }));
    await queue.sync('u1');
    assert.deepEqual(sent, ['mine']);
    assert.deepEqual(queueCounts(await queue.list(), 'u1'), { pending: 0, failed: 0, others: 1 });
    await queue.sync('u2');
    assert.deepEqual(sent, ['mine', 'other']);
  });

  test('dos sincronizaciones a la vez no envían la misma operación dos veces', async () => {
    const { queue, sent } = setup();
    await queue.add(operation({ id: 'a' }));
    await queue.add(operation({ id: 'b' }));
    const [first, second] = await Promise.all([queue.sync('u1'), queue.sync('u1')]);
    assert.equal(first, second);
    assert.deepEqual(sent, ['a', 'b']);
    assert.equal((await queue.sync('u1')).sent, 0);
  });

  test('dos pestañas con la misma cola no envían la misma operación dos veces', async () => {
    const store = memoryStore();
    const sent = [];
    const withLock = sharedLock();
    const tabA = setup({}, { store, sent, withLock }).queue;
    const tabB = setup({}, { store, sent, withLock }).queue;
    for (const id of ['a', 'b', 'c']) await tabA.add(operation({ id }));
    const [resultA, resultB] = await Promise.all([tabA.sync('u1'), tabB.sync('u1')]);
    assert.deepEqual(sent, ['a', 'b', 'c']);
    assert.equal(resultA.sent + resultB.sent, 3);
    assert.equal(store.items.size, 0);
  });

  test('sin el bloqueo entre pestañas la misma operación se enviaría dos veces', async () => {
    const store = memoryStore();
    const sent = [];
    const tabA = setup({}, { store, sent }).queue;
    const tabB = setup({}, { store, sent }).queue;
    await tabA.add(operation({ id: 'a' }));
    await Promise.all([tabA.sync('u1'), tabB.sync('u1')]);
    assert.deepEqual(sent, ['a', 'a']);
  });

  test('dos pestañas que registran a la vez reciben el mismo número; el orden lo decide la hora de registro', async () => {
    const store = memoryStore();
    const sent = [];
    const tabA = setup({}, { store, sent }).queue;
    const tabB = setup({}, { store, sent }).queue;
    await Promise.all([
      tabA.add(operation({ id: 'tarde', recordedAt: '2026-11-10T15:00:02.000Z' })),
      tabB.add(operation({ id: 'temprano', recordedAt: '2026-11-10T15:00:01.000Z' })),
    ]);
    const items = await tabA.list();
    assert.equal(items[0].seq, items[1].seq);
    await tabA.sync('u1');
    assert.deepEqual(sent, ['temprano', 'tarde']);
  });

  test('cada cambio en una pestaña avisa a las demás', async () => {
    const store = memoryStore();
    const channel = sharedChannel();
    const tabA = setup({ a: httpError(422, 'x') }, { store, channel: channel() }).queue;
    const tabB = setup({}, { store, channel: channel() }).queue;
    let seenInB = 0;
    let seenInA = 0;
    tabB.subscribe(() => (seenInB += 1));
    tabA.subscribe(() => (seenInA += 1));
    await tabA.add(operation({ id: 'a' }));
    assert.equal(seenInB, 1);
    await tabA.sync('u1');
    assert.equal(seenInB, 2);
    await tabB.retry('a');
    assert.equal(seenInA, 3);
  });

  test('descartar solo borra las que tienen error, salvo que se pidan también las pendientes', async () => {
    const { queue } = setup({ a: httpError(422, 'Producto desactivado.') });
    await queue.add(operation({ id: 'a' }));
    await queue.add(operation({ id: 'b', userId: 'u2' }));
    assert.equal(await queue.discard('b'), false);
    assert.equal(await queue.discard('a'), false);
    await queue.sync('u1');
    assert.equal(await queue.retry('missing'), false);
    assert.equal(await queue.discard('a'), true);
    assert.deepEqual(
      (await queue.list()).map((i) => i.id),
      ['b'],
    );
    assert.equal(await queue.discard('b', { includePending: true }), true);
    assert.deepEqual(await queue.list(), []);
  });

  test('las rechazadas por la hora, la fecha de la operación, la sucursal o un permiso no se pueden reintentar', async () => {
    const { queue } = setup({
      stock: httpError(422, 'x', { quantity: 'No hay suficiente existencia.' }),
      old: httpError(422, 'x', { occurredAt: 'La operación se registró hace más de 7 días.' }),
      date: httpError(422, 'x', { operationDate: 'Solo se pueden registrar operaciones de los últimos 31 días.' }),
      branch: httpError(409, 'Este usuario ya no está asignado a la sucursal.'),
      forbidden: httpError(403, 'Sin permiso.'),
    });
    for (const id of ['stock', 'old', 'date', 'branch', 'forbidden']) await queue.add(operation({ id }));
    await queue.sync('u1');
    assert.deepEqual(
      (await queue.list()).map((i) => [i.id, i.retryable]),
      [
        ['stock', true],
        ['old', false],
        ['date', false],
        ['branch', false],
        ['forbidden', false],
      ],
    );
    assert.equal(await queue.retry('old'), false);
    assert.equal(await queue.retry('date'), false);
    assert.equal(await queue.retry('stock'), true);
  });

  test('avisa a los suscriptores de cada cambio', async () => {
    const { queue } = setup({ b: httpError(422, 'x') });
    let calls = 0;
    const unsubscribe = queue.subscribe(() => (calls += 1));
    await queue.add(operation({ id: 'a' }));
    await queue.add(operation({ id: 'b' }));
    await queue.sync('u1');
    assert.equal(calls, 4);
    unsubscribe();
    await queue.discard('b');
    assert.equal(calls, 4);
  });
});

describe('fallas del servidor y cambio de usuario', () => {
  test('una operación que el servidor no puede guardar queda con error tras varios intentos y no traba las demás', async () => {
    const { queue, sent } = setup({ bad: httpError(500, 'x') });
    await queue.add(operation({ id: 'bad' }));
    await queue.add(operation({ id: 'good' }));
    for (let i = 1; i < MAX_SERVER_FAILURES; i += 1) {
      assert.deepEqual(await queue.sync('u1'), { status: 'offline', sent: 0, failed: 0 });
    }
    assert.deepEqual(await queue.sync('u1'), { status: 'done', sent: 1, failed: 1 });
    assert.deepEqual(sent, [...Array(MAX_SERVER_FAILURES).fill('bad'), 'good']);
    const [bad] = await queue.list();
    assert.equal(bad.status, QUEUE_STATUS.error);
    assert.equal(bad.retryable, true);
    assert.match(bad.error, /varios intentos/);

    // Al reintentar, vuelve a tener todos sus intentos.
    assert.equal(await queue.retry('bad'), true);
    assert.deepEqual(await queue.sync('u1'), { status: 'offline', sent: 0, failed: 0 });
    assert.equal((await queue.list())[0].status, QUEUE_STATUS.pending);
  });

  test('un rechazo por los datos y su reintento empiezan la cuenta de fallas de cero', async () => {
    const answers = [httpError(500, 'x'), httpError(422, 'x', { quantity: 'No hay suficiente existencia.' })];
    const { queue } = setup({ a: () => answers.shift() ?? httpError(500, 'x') });
    await queue.add(operation({ id: 'a' }));
    await queue.sync('u1');
    await queue.sync('u1');
    assert.equal((await queue.list())[0].serverFailures, 0);
    assert.equal(await queue.retry('a'), true);
    for (let i = 1; i < MAX_SERVER_FAILURES; i += 1) assert.equal((await queue.sync('u1')).status, 'offline');
    assert.equal((await queue.sync('u1')).failed, 1);
  });

  test('si la sesión ya es de otro usuario, la operación sigue pendiente y la cola no se pausa', async () => {
    let changed = true;
    const { queue } = setup({
      a: () => (changed ? Object.assign(httpError(409, 'otro usuario'), { code: 'user_changed' }) : undefined),
    });
    await queue.add(operation({ id: 'a' }));
    assert.deepEqual(await queue.sync('u1'), { status: 'user_changed', sent: 0, failed: 0 });
    const [item] = await queue.list();
    assert.equal(item.status, QUEUE_STATUS.pending);
    assert.equal(item.error, null);
    changed = false;
    assert.deepEqual(await queue.sync('u1'), { status: 'done', sent: 1, failed: 0 });
  });
});

describe('clasificación de respuestas', () => {
  test('qué se reintenta, qué pausa y qué queda con error', () => {
    assert.equal(classifyFailure(offlineError()), 'retry-later');
    assert.equal(classifyFailure(httpError(503, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(429, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(408, 'x')), 'retry-later');
    assert.equal(classifyFailure(undefined), 'retry-later');
    assert.equal(classifyFailure(httpError(502, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(504, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(500, 'x')), 'server-error');
    assert.equal(classifyFailure(httpError(401, 'x')), 'paused');
    assert.equal(classifyFailure(Object.assign(httpError(409, 'x'), { code: 'user_changed' })), 'other-user');
    for (const status of [400, 403, 404, 409, 422]) assert.equal(classifyFailure(httpError(status, 'x')), 'failed');
  });

  test('solo un rechazo por los datos de la operación se puede reintentar', () => {
    assert.equal(isRetryable(httpError(422, 'x', { quantity: 'No hay suficiente existencia.' })), true);
    assert.equal(isRetryable(httpError(422, 'x', { productId: 'El producto está desactivado.' })), true);
    assert.equal(isRetryable(httpError(422, 'x', { occurredAt: 'adelantada' })), false);
    assert.equal(
      isRetryable(httpError(422, 'x', { operationDate: 'Solo se pueden registrar operaciones de los últimos 31 días.' })),
      false,
    );
    for (const status of [400, 403, 404, 409]) assert.equal(isRetryable(httpError(status, 'x')), false, String(status));
  });

  test('agrupa lo guardado por usuario para la pantalla de entrada', () => {
    const items = [
      operation({ userId: 'u1', summary: { userName: 'Cajero A' } }),
      operation({ userId: 'u2', summary: { userName: 'Cajera B' } }),
      operation({ userId: 'u1', summary: { userName: 'Cajero A' } }),
    ];
    assert.deepEqual(waitingByUser(items), [
      { userName: 'Cajero A', count: 2 },
      { userName: 'Cajera B', count: 1 },
    ]);
    assert.deepEqual(waitingByUser([]), []);
  });

  test('el mensaje usa los errores por campo y si no hay, el general', () => {
    assert.equal(
      failureMessage(httpError(422, 'Revisar.', { quantity: 'Falta existencia.', occurredAt: 'Hora adelantada.' })),
      'Falta existencia. Hora adelantada.',
    );
    assert.equal(failureMessage(httpError(404, 'La operación no existe.')), 'La operación no existe.');
    assert.equal(failureMessage(httpError(400, '')), 'El servidor no aceptó la operación.');
  });
});

describe('estado e indicadores', () => {
  test('texto del indicador según lo que falta subir', () => {
    assert.deepEqual(syncStatusLabel({ pending: 0, failed: 0, others: 0 }), { tone: 'ok', text: 'Sincronizado' });
    assert.deepEqual(syncStatusLabel({ pending: 1, failed: 0, others: 0 }), { tone: 'pending', text: '1 pendiente' });
    assert.deepEqual(syncStatusLabel({ pending: 3, failed: 0, others: 2 }), { tone: 'pending', text: '3 pendientes' });
    assert.deepEqual(syncStatusLabel({ pending: 0, failed: 2, others: 0 }), { tone: 'error', text: '2 con error' });
    assert.deepEqual(syncStatusLabel({ pending: 2, failed: 1, others: 0 }), { tone: 'error', text: '2 pendientes, 1 con error' });
    assert.deepEqual(syncStatusLabel({ pending: 0, failed: 0, others: 4 }), { tone: 'pending', text: '4 de otro usuario' });
  });

  test('la existencia pendiente suma entradas y resta salidas con decimales, sin contar las rechazadas', () => {
    const items = [
      operation({ kind: 'entry', body: { productId: 'p1', quantity: '10.5' } }),
      operation({ kind: 'output', body: { productId: 'p1', quantity: '2.25' } }),
      operation({ kind: 'output', body: { productId: 'p1', quantity: '1,000' } }),
      { ...operation({ kind: 'output', body: { productId: 'p1', quantity: '4' } }), status: 'error' },
      { ...operation({ kind: 'output', body: { productId: 'p2', quantity: '4' } }), status: 'pending' },
      { ...operation({ kind: 'output', branchId: 'b2', body: { productId: 'p1', quantity: '4' } }), status: 'pending' },
      { ...operation({ kind: 'output', body: { productId: 'p1', quantity: 'abc' } }), status: 'pending' },
    ].map((item) => ({ status: 'pending', ...item }));
    assert.equal(pendingStockChange(items, { productId: 'p1', branchId: 'b1' }), 10500 - 2250 - 1000000);
    assert.equal(pendingStockChange([], { productId: 'p1', branchId: 'b1' }), 0);
  });
});
