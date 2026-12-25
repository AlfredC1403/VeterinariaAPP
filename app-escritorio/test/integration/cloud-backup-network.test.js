import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appWithCloud,
  assertSameRows,
  businessDay,
  cloudShop,
  fileShop,
  restoreFromCloud,
  sell,
  tempDir,
  testKeys,
} from './cloud-helpers.js';
import { startFakeDrive } from './fake-drive.js';
import { createAccountStore } from '../../src/main/cloud-backup/account.js';
import { superviseCloudBackup } from '../../src/main/cloud-backup/rpc.js';
import { LOG_SCREEN } from '../../src/main/cloud-backup/service.js';
import { CHUNK_BYTES as CHUNK } from '../../src/main/cloud-backup/uploader.js';

// Plan, Fase 13, fila Respaldo y red. Lo que ya cubre cloud-backup-upload.test.js (50 días sin internet, un corte,
// permiso quitado, cuenta llena en el log, venta durante la subida) no se repite aquí.

// 256 Kbps son 32 KB por segundo, el límite que se configura en Respaldo externo.
const SLOW_LINK_KBPS = 32;
const md5 = (data) => crypto.createHash('md5').update(data).digest('hex');

// Generador con semilla: la misma secuencia de fallas en cada corrida.
function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// fetch que pasa por una red controlada por la prueba. before(url, options) puede lanzar un error de red o esperar.
function controlledFetch() {
  const link = { before: null };
  const fetchThrough = async (url, options) => {
    await link.before?.(String(url), options);
    return fetch(url, options);
  };
  return { link, fetch: fetchThrough };
}

const networkError = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
const isChunk = (url, options) => url.includes('/session/') && options?.method === 'PUT' && options.body;

// Muchas filas con texto que no se comprime, para que el paquete del día pese varios bloques de 256 KiB. Con semilla
// fija: el mismo tamaño en cada corrida.
function bulkyChanges(c, rows, seed = 7) {
  const random = seededRandom(seed);
  const at = c.clock.now().toISOString();
  const insert = c.db.prepare(
    'INSERT INTO customers (name, name_key, credit_limit_cents, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
  );
  c.db.transaction(() => {
    for (let i = 0; i < rows; i += 1) {
      const bytes = Buffer.from(Array.from({ length: 54 }, () => Math.floor(random() * 256)));
      const name = `Cliente ${bytes.toString('base64')}`;
      insert.run(name, name.toLowerCase(), (i + 1) * 25, at, at);
    }
  })();
}

// Lo de la nube nunca se reemplaza: ningún archivo cambia de contenido y no hay dos vigentes con el mismo nombre.
function watchCloud(ctx) {
  const seen = new Map();
  return () => {
    const live = [];
    for (const f of ctx.drive.files.values()) {
      if (!f.name.endsWith('.vcr')) continue;
      const hash = md5(f.data);
      if (seen.has(f.id)) assert.equal(seen.get(f.id), hash, `${f.name} cambió en la nube`);
      seen.set(f.id, hash);
      if (!f.trashed) live.push(f.name);
    }
    assert.equal(new Set(live).size, live.length, 'dos archivos vigentes con el mismo nombre');
  };
}

// Todo lo que estaba en la cola llegó a la nube con los mismos bytes.
function queuedFiles(ctx) {
  return ctx.service.queue.list().map((item) => ({ name: item.name, md5: md5(fs.readFileSync(ctx.service.queue.file(item.name))) }));
}
function assertInCloud(ctx, files) {
  const folder = ctx.drive.folder('Principal');
  const cloud = new Map([...ctx.drive.files.values()].filter((f) => f.parents.includes(folder.id)).map((f) => [f.name, md5(f.data)]));
  for (const file of files) assert.equal(cloud.get(file.name), file.md5, `${file.name} no está igual en la nube`);
}

async function uploadEverything(ctx) {
  for (let attempt = 0; attempt < 5 && ctx.service.status().queueCount > 0; attempt += 1) await ctx.service.tick({ force: true });
  assert.equal(ctx.service.status().queueCount, 0);
}

const onlyInternalLog = (ctx) => assert.ok(ctx.logged.every((entry) => entry.screen === LOG_SCREEN && entry.source === 'main'));

test('100 días sin internet con ventas diarias: al volver a 256 Kbps sube todo sin pasar el límite y se restaura igual', async (t) => {
  const ctx = await cloudShop(t);
  ctx.drive.down = true;
  const app = appWithCloud(ctx);
  const customer = await app.call('customers.create', { name: 'Ana Castro', creditLimitCents: 100_000_000 });
  for (let day = 1; day <= 100; day += 1) await businessDay(ctx, app, day, customer);
  assert.deepEqual(app.appLogged, []);
  onlyInternalLog(ctx);
  const pending = queuedFiles(ctx);
  const bytes = ctx.service.queue.list().reduce((sum, item) => sum + item.size, 0);
  // La cola se reemplazó por copias base a los 30 días: lo pendiente es una copia base y lo que va después.
  assert.equal(ctx.service.queue.list()[0].kind, 'base');
  assert.ok(pending.length <= 30 * 3 + 1, `${pending.length} archivos en cola`);

  ctx.drive.down = false;
  ctx.service.setRateLimit({ rateLimitKbps: SLOW_LINK_KBPS });
  ctx.sleeps.length = 0;
  const check = watchCloud(ctx);
  await uploadEverything(ctx);
  check();
  assertInCloud(ctx, pending);
  const waited = ctx.sleeps.filter((ms) => ms !== 5000).reduce((sum, ms) => sum + ms, 0) / 1000;
  assert.ok(bytes / waited <= SLOW_LINK_KBPS * 1024, `${bytes} bytes en ${waited} s`);
  assertSameRows(await restoreFromCloud(ctx), ctx.c.file);
});

test('red intermitente con semilla, cortes a mitad de la subida y permiso de acceso vencido: nada se pierde', async (t) => {
  const net = controlledFetch();
  const ctx = await cloudShop(t, { fetch: net.fetch });
  const random = seededRandom(13);
  let chunks = 0;
  let expired = 0;
  let cuts = 0;
  // Falla una de cada tres llamadas; cada 5 bloques vence el permiso de acceso, que se renueva solo.
  net.link.before = async (url, options) => {
    if (isChunk(url, options) && ++chunks % 5 === 0) {
      ctx.drive.tokens.clear();
      expired += 1;
    }
    if (random() < 0.3) throw networkError();
  };
  const check = watchCloud(ctx);
  const app = appWithCloud(ctx);
  const customer = await app.call('customers.create', { name: 'Ana Castro', creditLimitCents: 100_000_000 });
  for (let day = 1; day <= 20; day += 1) {
    if (day % 3 === 0) bulkyChanges(ctx.c, 5000, day);
    // Un corte de conexión a una altura al azar de lo que se sube ese día.
    ctx.drive.cutAt = ctx.drive.received + Math.floor(random() * 3 * CHUNK);
    await businessDay(ctx, app, day, customer);
    // El superadmin fuerza la subida varias veces mientras la red sigue fallando.
    for (let i = 0; i < 6; i += 1) await ctx.service.tick({ force: true });
    if (ctx.drive.cutAt === null) cuts += 1;
    check();
  }
  assert.ok(cuts >= 3, `${cuts} cortes`);
  assert.ok(expired >= 5, `${chunks} bloques, ${expired} permisos vencidos`);
  assert.deepEqual(app.appLogged, []);
  onlyInternalLog(ctx);
  assert.ok(ctx.logged.some((entry) => entry.error.kind === 'network'));
  assert.ok(!ctx.logged.some((entry) => entry.error.kind === 'auth'), 'el permiso de acceso vencido se renueva sin anotar nada');

  net.link.before = null;
  ctx.drive.cutAt = null;
  const pending = queuedFiles(ctx);
  await uploadEverything(ctx);
  check();
  assertInCloud(ctx, pending);
  assertSameRows(await restoreFromCloud(ctx), ctx.c.file);
});

test('permiso quitado a mitad de un archivo: al volver sigue desde el último bloque confirmado', async (t) => {
  const net = controlledFetch();
  const ctx = await cloudShop(t, { fetch: net.fetch });
  bulkyChanges(ctx.c, 10_000);
  ctx.service.requestPackage();
  let sent = 0;
  net.link.before = async (url, options) => {
    if (!isChunk(url, options)) return;
    sent += options.body.length;
    if (sent === 2 * CHUNK) ctx.drive.revoked = true;
  };
  await ctx.service.tick();
  const [item] = ctx.service.queue.list();
  assert.ok(item.size > 3 * CHUNK, `${item.size} bytes`);
  assert.deepEqual(
    ctx.logged.map((entry) => entry.error.kind),
    ['auth'],
  );

  // Moises vuelve a dar el permiso: la subida no empieza de cero.
  ctx.drive.revoked = false;
  await uploadEverything(ctx);
  assert.ok(sent <= item.size + CHUNK, `se mandaron ${sent} bytes de ${item.size}`);
  assertSameRows(await restoreFromCloud(ctx), ctx.c.file);
});

test('cuenta llena diez días y luego con espacio: los paquetes esperan en la cola y suben todos', async (t) => {
  const ctx = await cloudShop(t);
  const check = watchCloud(ctx);
  const app = appWithCloud(ctx);
  const customer = await app.call('customers.create', { name: 'Ana Castro', creditLimitCents: 100_000_000 });
  ctx.drive.full = true;
  for (let day = 1; day <= 10; day += 1) await businessDay(ctx, app, day, customer);
  const pending = queuedFiles(ctx);
  assert.ok(pending.length >= 10, `${pending.length} archivos en cola`);
  assert.ok(ctx.logged.length <= 10 && ctx.logged.every((entry) => entry.error.kind === 'quota'));
  assert.deepEqual(app.appLogged, []);

  ctx.drive.full = false;
  await uploadEverything(ctx);
  check();
  assertInCloud(ctx, pending);
  assertSameRows(await restoreFromCloud(ctx), ctx.c.file);
});

test('un archivo que llega dañado a la nube se nota por el MD5 o el tamaño, va a la papelera y se vuelve a subir', async (t) => {
  const ctx = await cloudShop(t);
  const folder = ctx.drive.folder('Principal');
  for (const kind of ['byte', 'short']) {
    sell(ctx.c);
    ctx.service.requestPackage();
    ctx.drive.damage.push(kind);
    await ctx.service.tick();
    const [item] = ctx.service.queue.list();
    assert.ok(item, `${kind}: el paquete dañado sigue en la cola`);
    const trashed = [...ctx.drive.files.values()].filter((f) => f.name === item.name && f.trashed);
    assert.equal(trashed.length, 1, `${kind}: el dañado va a la papelera`);
    assert.equal(ctx.logged.at(-1).error.kind, 'unexpected');
    await ctx.service.tick({ force: true });
    assert.equal(ctx.service.status().queueCount, 0);
    assert.ok(ctx.drive.filesIn(folder.id).includes(item.name), `${kind}: subió de nuevo`);
  }
  assert.equal(ctx.logged.length, 2);
  assertSameRows(await restoreFromCloud(ctx), ctx.c.file);
});

const WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/main/cloud-backup/worker.js');
const identity = { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() };

// Lo que tarda una venta pedida desde la pantalla: la espera hasta que el proceso del programa la atiende más la venta.
async function saleLatency(c) {
  const askedAt = performance.now();
  await new Promise((resolve) => setImmediate(resolve));
  sell(c, 1000);
  return performance.now() - askedAt;
}

test('con una conexión de 256 Kbps subiendo desde el proceso del respaldo, la venta tarda lo mismo que sin subida', async (t) => {
  const dir = tempDir();
  const c = await fileShop(t, dir);
  const drive = await startFakeDrive(t);
  const accounts = createAccountStore({ dir: path.join(dir, 'cuenta'), ...identity });
  const logged = [];
  // El proceso aparte de verdad, con prioridad baja como en el programa.
  const supervisor = superviseCloudBackup({
    spawn() {
      const child = fork(WORKER, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      child.on('spawn', () => os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW));
      return {
        post: (message) => child.send(message),
        onMessage: (fn) => child.on('message', fn),
        onExit: (fn) => child.on('exit', (code) => fn(code)),
        kill: () => child.kill('SIGKILL'),
      };
    },
    init: () => ({
      dbFile: c.file,
      dataDir: dir,
      queueDir: path.join(dir, 'cola'),
      protection: true,
      account: accounts.load(),
      endpoints: drive.endpoints,
      timing: { startDelayMs: 50, intervalMs: 200, pauseMs: 10 },
    }),
    handlers: {
      saveAccount: (account) => Boolean(accounts.save(account)),
      openExternal: (url) => drive.consent(url),
    },
    logError: (entry) => logged.push(entry),
    restartMs: 50,
  });
  t.after(() => supervisor.stop());
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

  for (let i = 0; i < 5; i += 1) await saleLatency(c);
  const alone = [];
  for (let i = 0; i < 30; i += 1) alone.push(await saleLatency(c));

  // La copia base pesa varios bloques y sube a 32 KB por segundo: tarda bastante más que las ventas de abajo.
  bulkyChanges(c, 10_000);
  await supervisor.setRateLimit({ rateLimitKbps: SLOW_LINK_KBPS });
  await supervisor.connect({ clientId: 'cliente', clientSecret: 'secreto', publicKeyPem: testKeys().publicKeyPem });
  const end = Date.now() + 20_000;
  while (!drive.requests.some((r) => r.path.startsWith('/session/') && r.bytes > 0)) {
    assert.ok(Date.now() < end, 'la subida no empezó');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  // El cierre de caja pide un paquete mientras sube: armarlo lee la misma base en el otro proceso.
  supervisor.requestPackage();
  const during = [];
  for (let i = 0; i < 30; i += 1) {
    during.push(await saleLatency(c));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const status = await supervisor.status();
  assert.ok(status.uploading && status.queueCount >= 1, 'la subida seguía mientras se vendía');
  assert.ok(median(during) <= median(alone) * 2 + 2, `sin subida ${median(alone)} ms, con subida ${median(during)} ms`);
  assert.ok(Math.max(...during) < 250, `la venta más lenta tardó ${Math.max(...during)} ms`);
  assert.deepEqual(logged, []);
});
