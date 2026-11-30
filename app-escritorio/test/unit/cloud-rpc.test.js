import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPeer, superviseCloudBackup } from '../../src/main/cloud-backup/rpc.js';
import { UserError } from '../../src/main/errors.js';

// Dos extremos conectados, como el programa y el proceso del respaldo.
function pair() {
  const a = new EventEmitter();
  const b = new EventEmitter();
  const port = (from, to) => ({
    post: (m) => setImmediate(() => to.emit('message', structuredClone(m))),
    onMessage: (fn) => from.on('message', fn),
  });
  return [port(a, b), port(b, a)];
}

test('un pedido cruza con su respuesta; un UserError llega con su texto, código y campo', async () => {
  const [main, worker] = pair();
  createPeer(worker, {
    status: () => ({ queueCount: 2 }),
    setRateLimit: () => {
      throw new UserError('El límite tiene que ser de al menos 10 KB por segundo.', { field: 'rateLimitKbps' });
    },
    connect: async () => {
      throw new Error('detalle técnico');
    },
  });
  const peer = createPeer(main);
  assert.deepEqual(await peer.request('status'), { queueCount: 2 });
  await assert.rejects(
    peer.request('setRateLimit', { rateLimitKbps: 1 }),
    (error) => error instanceof UserError && error.field === 'rateLimitKbps',
  );
  await assert.rejects(peer.request('connect'), (error) => !(error instanceof UserError) && error.message === 'detalle técnico');
  await assert.rejects(peer.request('otro'), /Pedido desconocido: otro/);
});

test('un pedido sin respuesta falla al vencer su tiempo, y todos fallan si el otro lado se cierra', async () => {
  const [main] = pair();
  const peer = createPeer(main);
  await assert.rejects(peer.request('status', null, { timeoutMs: 20 }), /status no respondió en 20 ms/);
  const waiting = peer.request('status');
  peer.close('se cerró');
  await assert.rejects(waiting, /se cerró/);
  const broken = createPeer({
    post: () => {
      throw new Error('canal cerrado');
    },
    onMessage: () => {},
  });
  await assert.rejects(broken.request('status'), /canal cerrado/);
});

// Proceso de mentira: atiende los pedidos como el de verdad y se puede "caer".
function fakeSpawner() {
  const children = [];
  const spawn = () => {
    const [main, worker] = pair();
    const events = new EventEmitter();
    const child = {
      ...main,
      inits: [],
      onExit: (fn) => events.on('exit', fn),
      kill: () => events.emit('exit', null),
      crash: (code = 1) => events.emit('exit', code),
      stopped: false,
    };
    createPeer(worker, {
      init: (config) => child.inits.push(config),
      status: () => ({ child: children.indexOf(child) }),
      requestPackage: () => {
        child.packages = (child.packages ?? 0) + 1;
      },
      stop: () => {
        child.stopped = true;
        if (!child.hang) setImmediate(() => events.emit('exit', 0));
      },
    });
    children.push(child);
    return child;
  };
  return { spawn, children };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

// En Windows un temporizador tarda hasta unos 15 ms: se espera la condición en lugar de un tiempo fijo.
async function until(check, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) assert.fail('no pasó a tiempo');
    await tick();
  }
}

test('si el proceso del respaldo se cierra solo, se anota y se vuelve a abrir con datos leídos de nuevo', async () => {
  const { spawn, children } = fakeSpawner();
  const logged = [];
  let starts = 0;
  const supervisor = superviseCloudBackup({
    spawn,
    init: () => ({ start: ++starts }),
    handlers: {},
    logError: (entry) => logged.push(entry),
    restartMs: 1,
  });
  await until(() => children[0]?.inits.length === 1);
  assert.deepEqual(children[0].inits, [{ start: 1 }]);
  assert.deepEqual(await supervisor.status(), { child: 0 });
  supervisor.requestPackage();
  await until(() => children[0].packages === 1);

  const waiting = supervisor.status();
  children[0].crash(3);
  await assert.rejects(waiting, /se cerró/);
  await assert.rejects(supervisor.status(), /no está abierto/);
  supervisor.requestPackage();
  assert.equal(logged.length, 1);
  assert.equal(logged[0].screen, 'respaldo nube');
  assert.match(logged[0].error.message, /^\[unexpected\] El proceso del respaldo se cerró \(código 3\)/);
  await until(() => children[1]?.inits.length === 1);
  assert.equal(children.length, 2);
  assert.deepEqual(children[1].inits, [{ start: 2 }]);
  assert.deepEqual(await supervisor.status(), { child: 1 });

  await supervisor.stop();
  assert.equal(children[1].stopped, true);
  await tick();
  assert.equal(children.length, 2, 'al detenerlo no se vuelve a abrir');
  assert.equal(logged.length, 1);
});

test('si se cae seguido, cada reinicio espera el doble; al detenerlo y no responder se cierra a la fuerza', async () => {
  const { spawn, children } = fakeSpawner();
  let clock = 0;
  const logged = [];
  const supervisor = superviseCloudBackup({
    spawn,
    init: () => ({}),
    handlers: {},
    logError: (entry) => logged.push(entry.error.message),
    restartMs: 1,
    maxRestartMs: 4,
    stableMs: 1000,
    stopTimeoutMs: 20,
    now: () => clock,
  });
  for (let i = 0; i < 4; i += 1) {
    children.at(-1).crash();
    await until(() => children.length === i + 2);
  }
  assert.deepEqual(
    logged.map((m) => /en ([\d.]+) s/.exec(m)[1]),
    ['0.001', '0.002', '0.004', '0.004'],
  );
  // Un proceso que duró más que stableMs vuelve a la espera corta.
  clock = 5000;
  children.at(-1).crash();
  assert.match(logged.at(-1), /en 0\.001 s/);
  await until(() => children.length === 6);
  const last = children.at(-1);
  last.hang = true;
  let killed = false;
  last.kill = () => {
    killed = true;
  };
  await supervisor.stop();
  assert.equal(killed, true);
  await supervisor.stop();
});

test('si no se pueden leer los datos de arranque, se anota, se cierra ese proceso y se vuelve a intentar', async () => {
  const { spawn, children } = fakeSpawner();
  const logged = [];
  let tries = 0;
  const supervisor = superviseCloudBackup({
    spawn,
    init: () => {
      tries += 1;
      if (tries === 1) throw new Error('cuenta.bin: EACCES');
      return { ok: true };
    },
    handlers: {},
    logError: (entry) => logged.push(entry.error.message),
    restartMs: 1,
  });
  await until(() => children[1]?.inits.length === 1);
  assert.equal(children.length, 2);
  assert.deepEqual(children[1].inits, [{ ok: true }]);
  assert.match(logged[0], /^\[unexpected\] cuenta\.bin: EACCES/);
  await supervisor.stop();
});
