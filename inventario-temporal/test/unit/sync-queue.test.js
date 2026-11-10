import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUEUE_STATUS,
  classifyFailure,
  createSyncQueue,
  failureMessage,
  pendingStockChange,
  queueCounts,
  syncStatusLabel,
} from '../../public/js/shared/sync-queue.js';
import { filterCatalog, pageOf } from '../../public/js/shared/offline-catalog.js';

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
function setup(responses = {}) {
  const store = memoryStore();
  const sent = [];
  const queue = createSyncQueue({
    store,
    send: async (item) => {
      sent.push(item.id);
      const response = typeof responses[item.id] === 'function' ? responses[item.id]() : responses[item.id];
      if (response instanceof Error) throw response;
      return response ?? { id: item.id, duplicate: false };
    },
  });
  return { store, sent, queue };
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
    assert.equal(queue.paused, true);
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
    assert.equal(queue.running, false);
  });

  test('descartar solo borra las que tienen error', async () => {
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

describe('clasificación de respuestas', () => {
  test('qué se reintenta, qué pausa y qué queda con error', () => {
    assert.equal(classifyFailure(offlineError()), 'retry-later');
    assert.equal(classifyFailure(httpError(503, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(429, 'x')), 'retry-later');
    assert.equal(classifyFailure(httpError(408, 'x')), 'retry-later');
    assert.equal(classifyFailure(undefined), 'retry-later');
    assert.equal(classifyFailure(httpError(401, 'x')), 'paused');
    for (const status of [400, 403, 404, 409, 422]) assert.equal(classifyFailure(httpError(status, 'x')), 'failed');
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

describe('catálogo guardado', () => {
  const items = [
    { id: '1', name: 'Vacuna Rabia', code: 'VR-1', categoryId: 'c1', stock: 0, lowStock: true, expiryStatus: 'none' },
    { id: '2', name: 'Alimento Cachorro', code: null, categoryId: 'c2', stock: 5000, lowStock: true, expiryStatus: 'red' },
    { id: '3', name: 'Antipulgas', code: 'AP', categoryId: 'c1', stock: 20000, lowStock: false, expiryStatus: 'expired' },
    { id: '4', name: 'Collar', code: 'COL', categoryId: 'c2', stock: 3000, lowStock: false, expiryStatus: 'yellow' },
  ];

  test('busca por nombre sin tildes ni mayúsculas, y por código', () => {
    assert.deepEqual(
      filterCatalog(items, { q: 'VACÚNA' }).map((p) => p.id),
      ['1'],
    );
    assert.deepEqual(
      filterCatalog(items, { q: 'ap' }).map((p) => p.id),
      ['3'],
    );
    assert.equal(filterCatalog(items).length, 4);
  });

  test('filtra por categoría y por estado', () => {
    assert.deepEqual(
      filterCatalog(items, { categoryId: 'c2' }).map((p) => p.id),
      ['2', '4'],
    );
    assert.deepEqual(
      filterCatalog(items, { status: 'out' }).map((p) => p.id),
      ['1'],
    );
    assert.deepEqual(
      filterCatalog(items, { status: 'low' }).map((p) => p.id),
      ['1', '2'],
    );
    assert.deepEqual(
      ['expired', 'red', 'yellow'].map((status) => filterCatalog(items, { status }).map((p) => p.id)),
      [['3'], ['2'], ['4']],
    );
    assert.equal(filterCatalog(items, { status: 'raro' }).length, 4);
  });

  test('pagina y ajusta la página si se pasa del total', () => {
    const list = Array.from({ length: 27 }, (_, i) => i);
    assert.deepEqual(pageOf(list, { page: 2, pageSize: 25 }), { items: [25, 26], total: 27, page: 2, pageSize: 25, pages: 2 });
    assert.equal(pageOf(list, { page: 9, pageSize: 10 }).page, 3);
    assert.deepEqual(pageOf([], { page: 1, pageSize: 10 }), { items: [], total: 0, page: 1, pageSize: 10, pages: 1 });
  });
});
