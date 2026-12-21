import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { appWithCloud, businessDay, businessRows, cloudShop, restoreFromCloud, sell } from './cloud-helpers.js';
import { LOG_SCREEN } from '../../src/main/cloud-backup/service.js';

// Plan, Fase 13, fila Respaldo y red. Lo que ya cubre cloud-backup-upload.test.js (50 días sin internet, un corte,
// permiso quitado, cuenta llena en el log, venta durante la subida) no se repite aquí.

// 256 Kbps son 32 KB por segundo, el límite que se configura en Respaldo externo.
const SLOW_LINK_KBPS = 32;
const CHUNK = 256 * 1024;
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

// Muchas filas con texto al azar, para que el paquete del día pese varios bloques de 256 KiB.
function bulkyChanges(ctx, rows) {
  const at = ctx.clock.now().toISOString();
  const insert = ctx.c.db.prepare(
    'INSERT INTO customers (name, name_key, credit_limit_cents, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
  );
  ctx.c.db.transaction(() => {
    for (let i = 0; i < rows; i += 1) {
      const name = `Cliente ${crypto.randomBytes(54).toString('base64')}`;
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
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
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
    if (day % 3 === 0) bulkyChanges(ctx, 5000);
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
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('permiso quitado a mitad de un archivo: al volver sigue desde el último bloque confirmado', async (t) => {
  const net = controlledFetch();
  const ctx = await cloudShop(t, { fetch: net.fetch });
  bulkyChanges(ctx, 10_000);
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
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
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
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('con una conexión de 256 Kbps subiendo, la venta tarda lo mismo que sin subida', async (t) => {
  const net = controlledFetch();
  const ctx = await cloudShop(t, { realTime: true, fetch: net.fetch });
  ctx.service.setRateLimit({ rateLimitKbps: SLOW_LINK_KBPS });
  // La red misma también es lenta: cada bloque tarda lo que tardaría a 256 Kbps, recortado para la prueba.
  net.link.before = async (url, options) => {
    if (isChunk(url, options)) await new Promise((resolve) => setTimeout(resolve, 1000));
  };
  const time = () => {
    const startedAt = process.hrtime.bigint();
    sell(ctx.c, 1000);
    return Number(process.hrtime.bigint() - startedAt) / 1e6;
  };
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (let i = 0; i < 5; i += 1) time();
  const alone = [];
  for (let i = 0; i < 30; i += 1) alone.push(time());
  bulkyChanges(ctx, 10_000);
  ctx.service.requestPackage();
  const during = [];
  for (let i = 0; i < 30; i += 1) {
    during.push(time());
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(ctx.service.status().uploading, 'la subida seguía mientras se vendía');
  assert.ok(median(during) <= median(alone) * 2 + 2, `sin subida ${median(alone)} ms, con subida ${median(during)} ms`);
});
