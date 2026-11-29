import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { busyDay, businessRows, fileShop, ok, sell, tempDir, testKeys } from './cloud-helpers.js';
import { fakeClock } from './helpers.js';
import { startFakeDrive } from './fake-drive.js';
import { createAccountStore } from '../../src/main/cloud-backup/account.js';
import { createCloudBackup, LOG_SCREEN, ROOT_FOLDER } from '../../src/main/cloud-backup/service.js';
import { itemName } from '../../src/main/cloud-backup/queue.js';
import { readState } from '../../src/main/cloud-backup/local.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import {
  CLOUD_AUTH_FAILED,
  CLOUD_AUTH_OFFLINE,
  CLOUD_CLIENT_ID_MISSING,
  CLOUD_CONNECT_CANCELLED,
  CLOUD_KEY_INVALID,
  CLOUD_NO_PROTECTION,
  CLOUD_RATE_MAX,
  CLOUD_RATE_MIN,
} from '../../src/renderer/js/shared/cloud.js';

const DAY = 86_400_000;
const identity = { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() };

// Sucursal con la nube de mentira. El reloj es virtual: sleep lo adelanta en vez de esperar, así se mide la
// velocidad de subida sin que la prueba tarde.
async function setup(t, { connect = true, protection = identity, realTime = false } = {}) {
  // Se registra antes que la base para que el respaldo se detenga antes de cerrarla.
  const services = [];
  t.after(() => Promise.all(services.map((service) => service.stop())));
  const dir = tempDir(t);
  const clock = fakeClock();
  const c = await fileShop(t, dir, { clock });
  const drive = await startFakeDrive(t);
  const accounts = protection ? createAccountStore({ dir: path.join(dir, 'cuenta'), ...protection }) : null;
  const sleeps = [];
  const logged = [];
  const build = () =>
    createCloudBackup({
      db: c.db,
      queueDir: path.join(dir, 'cola'),
      accounts,
      logError: (entry) => {
        logged.push(entry);
        c.db
          .prepare('INSERT INTO error_log (occurred_at, screen, source, message) VALUES (?, ?, ?, ?)')
          .run(clock.now().toISOString(), entry.screen, entry.source, String(entry.error?.message ?? entry.error));
      },
      endpoints: drive.endpoints,
      openExternal: (url) => drive.consent(url),
      now: realTime ? () => new Date() : clock.now,
      sleep: realTime
        ? undefined
        : async (ms) => {
            sleeps.push(ms);
            clock.advance(ms / 60_000);
          },
      pauseMs: 5000,
    });
  const make = () => {
    const service = build();
    services.push(service);
    return service;
  };
  const service = make();
  if (connect) {
    await service.connect(connectArgs());
    await service.tick();
  }
  return { c, dir, clock, drive, accounts, service, make, sleeps, logged };
}

const connectArgs = (extra = {}) => ({
  clientId: 'cliente.apps',
  clientSecret: 'secreto',
  publicKeyPem: testKeys().publicKeyPem,
  ...extra,
});

// Descarga la carpeta de la sucursal y restaura, como haría Moises.
async function restoreFromCloud(ctx) {
  const folder = ctx.drive.folder('Principal');
  const out = path.join(ctx.dir, 'descarga');
  fs.mkdirSync(out, { recursive: true });
  for (const f of ctx.drive.files.values()) {
    if (f.parents.includes(folder.id) && !f.trashed) fs.writeFileSync(path.join(out, f.name), f.data);
  }
  const files = fs.readdirSync(out).map((name) => path.join(out, name));
  const db = path.join(ctx.dir, 'restaurada.db');
  fs.rmSync(db, { force: true });
  await restore({ files, privateKey: testKeys().privateKey, outFile: db, workDir: path.join(ctx.dir, 'trabajo') });
  return db;
}

// Un cambio sin pasar por la sesión, que se cierra sola cuando el reloj de la prueba avanza días.
function addCustomer(ctx, n) {
  const at = ctx.clock.now().toISOString();
  ctx.c.db
    .prepare('INSERT INTO customers (name, name_key, credit_limit_cents, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
    .run(`Cliente ${n}`, `cliente ${n}`, n * 1025, at, at);
}

// Un archivo de prueba en la cola, con un número alto para no chocar con los paquetes que arma el respaldo.
function addQueueFile(ctx, name, bytes) {
  const data = crypto.randomBytes(bytes);
  fs.writeFileSync(ctx.service.queue.file(name), data);
  return data;
}

test('al conectar la cuenta sube una copia base a la carpeta de la sucursal y después los paquetes', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  const root = ctx.drive.folder(ROOT_FOLDER);
  const folder = ctx.drive.folder('Principal');
  assert.ok(root && folder);
  assert.deepEqual(folder.parents, [root.id]);
  assert.match(folder.name, /^Principal [0-9a-f]{8}$/);
  assert.deepEqual(ctx.drive.filesIn(folder.id), [itemName('base', 1)]);

  busyDay(ctx.c);
  ctx.service.requestPackage();
  await ctx.service.tick();
  assert.deepEqual(ctx.drive.filesIn(folder.id), [itemName('base', 1), itemName('paquete', 2)]);
  const status = ctx.service.status();
  assert.equal(status.queueCount, 0);
  assert.equal(status.confirmedName, itemName('paquete', 2));
  assert.equal(status.connected, true);
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
  assert.deepEqual(ctx.logged, []);
});

test('el cierre de caja pide un paquete de cambios', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  sell(ctx.c);
  const api = (await import('../../src/main/api.js')).createApi({
    db: ctx.c.db,
    version: '0.10.0',
    logError: () => {},
    sessions: ctx.c.sessions,
    cloudBackup: ctx.service,
    now: ctx.clock.now,
  });
  const { session } = ok(api.call('cash.status'));
  ok(api.call('cash.close', { id: crypto.randomUUID(), countedCashCents: session.summary.expectedCashCents }));
  await new Promise((resolve) => setImmediate(resolve));
  await ctx.service.tick();
  assert.deepEqual(ctx.drive.filesIn(ctx.drive.folder('Principal').id), [itemName('base', 1), itemName('paquete', 2)]);
});

test('si se corta la red a mitad de una subida, lo de la nube sigue completo y el archivo se retoma donde quedó', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  const folder = ctx.drive.folder('Principal');
  const data = addQueueFile(ctx, itemName('paquete', 900), 1_000_000);
  ctx.drive.cutAt = ctx.drive.received + 600_000;
  await ctx.service.tick();
  assert.ok(!ctx.drive.filesIn(folder.id).includes(itemName('paquete', 900)), 'nada a medias en la carpeta');
  assert.ok(ctx.drive.filesIn(folder.id).includes(itemName('base', 1)));
  assert.equal(ctx.service.status().queueCount, 1);
  assert.equal(ctx.logged.length, 1);
  assert.equal(ctx.logged[0].screen, LOG_SCREEN);
  assert.equal(ctx.logged[0].error.kind, 'network');

  const sentBefore = ctx.drive.received;
  await ctx.service.uploadNow();
  await ctx.service.tick({ force: true });
  const uploaded = [...ctx.drive.files.values()].find((f) => f.name === itemName('paquete', 900));
  assert.ok(uploaded.data.equals(data));
  // Retomó desde el último bloque confirmado (512 KiB), no desde cero.
  assert.equal(ctx.drive.received - sentBefore, 1_000_000 - 524_288);
  assert.equal(ctx.service.status().queueCount, 0);
});

test('si la nube ya no acepta retomar, el archivo se sube de nuevo desde el principio', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  const data = addQueueFile(ctx, itemName('paquete', 900), 700_000);
  ctx.drive.cutAt = ctx.drive.received + 300_000;
  await ctx.service.tick();
  ctx.drive.expireSessions();
  await ctx.service.tick({ force: true });
  const uploaded = [...ctx.drive.files.values()].filter((f) => f.name === itemName('paquete', 900));
  assert.equal(uploaded.length, 1);
  assert.ok(uploaded[0].data.equals(data));
});

test('si el archivo ya estaba en la nube no se sube otra vez; si hay otro con el mismo nombre, no se toca', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  const folder = ctx.drive.folder('Principal');
  // Subió pero se perdió la confirmación (por ejemplo, se apagó la computadora justo al terminar).
  const same = addQueueFile(ctx, itemName('paquete', 900), 1000);
  ctx.drive.files.set('previo', {
    id: 'previo',
    name: itemName('paquete', 900),
    parents: [folder.id],
    data: same,
    mimeType: 'x',
    trashed: false,
  });
  // Otro archivo con el nombre del siguiente y distinto contenido.
  ctx.drive.files.set('ajeno', {
    id: 'ajeno',
    name: itemName('paquete', 901),
    parents: [folder.id],
    data: Buffer.from('otro'),
    mimeType: 'x',
    trashed: false,
  });
  const mine = addQueueFile(ctx, itemName('paquete', 901), 1000);
  await ctx.service.tick({ force: true });
  const started = [...ctx.drive.sessions.values()].map((session) => session.name);
  assert.ok(!started.includes(itemName('paquete', 900)), 'el 900 ya estaba y no se subió');
  assert.equal(ctx.drive.files.get('ajeno').data.toString(), 'otro');
  const renamed = [...ctx.drive.files.values()].find((f) => /^paquete-000901-[0-9a-f]{6}\.vcr$/.test(f.name));
  assert.ok(renamed.data.equals(mine));
});

test('50 días sin internet: al volver sube en orden, de a uno, sin pasar el límite y lo restaurado es idéntico', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  ctx.drive.down = true;
  const start = ctx.clock.now().getTime();
  for (let day = 1; day <= 50; day += 1) {
    ctx.clock.advance((start + day * DAY - ctx.clock.now().getTime()) / 60_000);
    addCustomer(ctx, day);
    await ctx.service.tick();
  }
  const queued = ctx.service.queue.list();
  // A los 30 días la cola se reemplazó por una copia base: lo que sigue son los paquetes de los días siguientes.
  assert.equal(queued[0].kind, 'base');
  assert.ok(queued.slice(1).every((item) => item.kind === 'paquete'));
  assert.ok(queued.length < 30);
  assert.ok(ctx.logged.length >= 1 && ctx.logged.every((entry) => entry.screen === LOG_SCREEN));

  ctx.drive.down = false;
  ctx.drive.requests.length = 0;
  ctx.c.db.prepare('UPDATE cloud_backup_state SET rate_limit_kbps = 100').run();
  ctx.sleeps.length = 0;
  await ctx.service.tick({ force: true });
  assert.equal(ctx.service.status().queueCount, 0);
  const uploadOrder = ctx.drive.requests.filter((r) => r.path === '/upload/drive/v3/files').length;
  assert.equal(uploadOrder, queued.length);
  // De a uno: cada subida termina antes de que empiece la siguiente.
  let open = 0;
  for (const r of ctx.drive.requests) {
    if (r.path === '/upload/drive/v3/files') {
      assert.equal(open, 0);
      open = 1;
    }
    if (r.path.startsWith('/drive/v3/files/') && open) open = 0;
  }
  const names = [...ctx.drive.files.values()].filter((f) => f.name.endsWith('.vcr')).map((f) => f.name);
  const expected = queued.map((item) => item.name);
  assert.deepEqual(names.slice(-expected.length), expected);
  // Límite de 100 KB/s con un reloj que solo avanza al esperar: bytes subidos / tiempo esperado.
  const bytes = queued.reduce((sum, item) => sum + item.size, 0);
  const waited = ctx.sleeps.reduce((sum, ms) => sum + ms, 0) / 1000;
  assert.ok(bytes / waited <= 100 * 1024, `${bytes} bytes en ${waited} s`);
  assert.ok(ctx.sleeps.filter((ms) => ms === 5000).length >= queued.length - 1, 'pausa entre archivos');
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('con el límite bajo, cada bloque espera lo suyo y el promedio no pasa del límite', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  ok({ ok: true, value: ctx.service.setRateLimit({ rateLimitKbps: 50 }) });
  addQueueFile(ctx, itemName('paquete', 900), 1_048_576);
  ctx.sleeps.length = 0;
  await ctx.service.tick({ force: true });
  const waited = ctx.sleeps.filter((ms) => ms !== 5000).reduce((sum, ms) => sum + ms, 0) / 1000;
  assert.ok(1_048_576 / waited <= 50 * 1024 + 1);
  assert.ok(waited >= 1_048_576 / (50 * 1024) - 6, `esperó ${waited} s`);
});

test('una venta mientras sube tarda lo mismo que sin subida', async (t) => {
  const ctx = await setup(t, { realTime: true });
  await ctx.service.tick();
  ok({ ok: true, value: ctx.service.setRateLimit({ rateLimitKbps: 1000 }) });
  const time = () => {
    const startedAt = process.hrtime.bigint();
    sell(ctx.c, 1000);
    return Number(process.hrtime.bigint() - startedAt) / 1e6;
  };
  const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (let i = 0; i < 5; i += 1) time();
  const alone = [];
  for (let i = 0; i < 30; i += 1) alone.push(time());
  addQueueFile(ctx, itemName('paquete', 900), 2_000_000);
  const upload = ctx.service.tick({ force: true });
  const during = [];
  for (let i = 0; i < 30; i += 1) {
    during.push(time());
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(ctx.service.status().uploading, 'la subida seguía mientras se vendía');
  await upload;
  assert.ok(median(during) <= median(alone) * 2 + 2, `sin subida ${median(alone)} ms, con subida ${median(during)} ms`);
});

test('si se apaga la computadora con archivos en cola, al encender la cola sigue y se sube', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();
  ctx.drive.down = true;
  for (let i = 0; i < 3; i += 1) {
    sell(ctx.c);
    ctx.service.requestPackage();
    await ctx.service.tick();
  }
  assert.equal(ctx.service.status().queueCount, 3);
  await ctx.service.stop();
  // Un archivo que quedó a medias al apagar no cuenta.
  fs.writeFileSync(ctx.service.queue.file(`${itemName('paquete', 9)}.tmp`), 'a medias');

  const again = ctx.make();
  assert.equal(again.status().queueCount, 3);
  assert.equal(fs.existsSync(again.queue.file(`${itemName('paquete', 9)}.tmp`)), false);
  ctx.drive.down = false;
  await again.tick({ force: true });
  assert.deepEqual(
    ctx.drive.filesIn(ctx.drive.folder('Principal').id),
    [1, 2, 3, 4].map((seq) => itemName(seq === 1 ? 'base' : 'paquete', seq)),
  );
});

test('permiso vencido, cuenta llena y carpeta borrada a mano: solo líneas en el log, una por día', async (t) => {
  const ctx = await setup(t);
  await ctx.service.tick();

  ctx.drive.revoked = true;
  sell(ctx.c);
  for (let i = 0; i < 3; i += 1) {
    ctx.service.requestPackage();
    await ctx.service.tick({ force: true });
  }
  assert.equal(ctx.logged.length, 1);
  assert.equal(ctx.logged[0].error.kind, 'auth');
  assert.ok(ctx.service.status().nextAttemptAt);
  // Sin forzar, espera 6 horas antes de volver a intentar.
  const requests = ctx.drive.requests.length;
  await ctx.service.tick();
  assert.equal(ctx.drive.requests.length, requests);

  ctx.drive.revoked = false;
  ctx.drive.full = true;
  await ctx.service.tick({ force: true });
  await ctx.service.tick({ force: true });
  assert.deepEqual(
    ctx.logged.map((e) => e.error.kind),
    ['auth', 'quota'],
  );

  ctx.drive.full = false;
  const oldFolder = ctx.drive.folder('Principal');
  ctx.drive.deleteFolder(oldFolder.id);
  await ctx.service.tick({ force: true });
  assert.equal(ctx.logged.at(-1).error.kind, 'missing-folder');
  ctx.clock.advance(30);
  await ctx.service.tick({ force: true });
  await ctx.service.tick({ force: true });
  const folder = ctx.drive.folder('Principal');
  assert.notEqual(folder.id, oldFolder.id);
  // En la carpeta nueva empieza con una copia base; los paquetes que dependían de la carpeta perdida se descartaron.
  const names = ctx.drive.filesIn(folder.id);
  assert.match(names[0], /^base-/);
  assert.equal(ctx.service.status().queueCount, 0);
  assert.ok(ctx.logged.every((entry) => entry.screen === LOG_SCREEN && entry.source === 'main'));
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('con más de dos copias base, las viejas y sus paquetes van a la papelera; quedan las dos últimas completas', async (t) => {
  const ctx = await setup(t);
  for (let month = 0; month < 3; month += 1) {
    await ctx.service.tick();
    addCustomer(ctx, month + 1);
    ctx.service.requestPackage();
    await ctx.service.tick();
    ctx.clock.advance(31 * 24 * 60);
  }
  await ctx.service.tick();
  const folder = ctx.drive.folder('Principal');
  const kept = ctx.drive.filesIn(folder.id);
  const trashed = [...ctx.drive.files.values()].filter((f) => f.trashed).map((f) => f.name);
  // Cuatro copias base (la primera y una por mes): quedan las dos últimas y el paquete entre ellas.
  assert.deepEqual(trashed.sort(), ['base-000001.vcr', 'base-000003.vcr', 'paquete-000002.vcr', 'paquete-000004.vcr']);
  assert.deepEqual(kept, ['base-000005.vcr', 'base-000007.vcr', 'paquete-000006.vcr']);
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('sin cuenta configurada no arma nada, no usa la red y vacía el registro de cambios', async (t) => {
  const ctx = await setup(t, { connect: false });
  busyDay(ctx.c);
  await ctx.service.tick();
  assert.equal(ctx.drive.requests.length, 0);
  assert.equal(ctx.service.status().queueCount, 0);
  assert.equal(ctx.c.db.prepare('SELECT count(*) FROM cloud_backup_changes').pluck().get(), 0);
  assert.equal(readState(ctx.c.db).needsBase, true);
  assert.deepEqual(ctx.logged, []);
});

test('conectar la cuenta revisa cada campo y no guarda nada si Google no da el permiso', async (t) => {
  const ctx = await setup(t, { connect: false });
  const fails = async (args, message, field) => {
    await assert.rejects(ctx.service.connect(args), (error) => error.message === message && error.field === field);
  };
  await fails(connectArgs({ clientId: '  ' }), CLOUD_CLIENT_ID_MISSING, 'clientId');
  await fails(connectArgs({ publicKeyPem: 'texto' }), CLOUD_KEY_INVALID, 'publicKeyPem');
  const small = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  await fails(connectArgs({ publicKeyPem: small.publicKey }), CLOUD_KEY_INVALID, 'publicKeyPem');
  ctx.drive.consent = async (url) => {
    const back = new URL(new URL(url).searchParams.get('redirect_uri'));
    back.searchParams.set('error', 'access_denied');
    await fetch(back);
  };
  await fails(connectArgs(), CLOUD_AUTH_FAILED, null);
  assert.equal(ctx.accounts.load(), null);
  assert.equal(ctx.logged.length, 1);

  const noProtection = await setup(t, { connect: false, protection: null });
  await assert.rejects(noProtection.service.connect(connectArgs()), { message: CLOUD_NO_PROTECTION });
  assert.equal(noProtection.service.status().protection, false);
});

test('el límite de velocidad acepta de 10 a 10000 KB por segundo', async (t) => {
  const ctx = await setup(t, { connect: false });
  assert.throws(() => ctx.service.setRateLimit({ rateLimitKbps: 9 }), { message: CLOUD_RATE_MIN });
  assert.throws(() => ctx.service.setRateLimit({ rateLimitKbps: 10001 }), { message: CLOUD_RATE_MAX });
  assert.throws(() => ctx.service.setRateLimit({ rateLimitKbps: 12.5 }), { field: 'rateLimitKbps' });
  assert.throws(() => ctx.service.setRateLimit({ rateLimitKbps: '100' }), { field: 'rateLimitKbps' });
  assert.equal(ctx.service.setRateLimit({ rateLimitKbps: 10 }).rateLimitKbps, 10);
  assert.equal(ctx.service.setRateLimit({ rateLimitKbps: 10000 }).rateLimitKbps, 10000);
});

test('la cuenta queda cifrada en el disco: el permiso no se lee en claro', async (t) => {
  const xor = {
    protect: (text) => Buffer.from(text).map((b) => b ^ 0x5a),
    unprotect: (bytes) => Buffer.from(bytes.map((b) => b ^ 0x5a)).toString(),
  };
  const ctx = await setup(t, { protection: xor });
  const raw = fs.readFileSync(path.join(ctx.dir, 'cuenta', 'cuenta.bin')).toString('latin1');
  assert.ok(!raw.includes('permiso-1') && !raw.includes('secreto'));
  assert.equal(ctx.accounts.load().refreshToken, 'permiso-1');
});

// Lo que hay en la carpeta de la sucursal, bajado como haría Moises, para restaurar con la clave que se pida.
function downloadFolder(ctx, folder = ctx.drive.folder('Principal')) {
  const out = path.join(ctx.dir, `descarga-${crypto.randomUUID()}`);
  fs.mkdirSync(out);
  for (const f of ctx.drive.files.values())
    if (f.parents.includes(folder.id) && !f.trashed) fs.writeFileSync(path.join(out, f.name), f.data);
  return fs.readdirSync(out).map((name) => path.join(out, name));
}

test('después de mucho tiempo sin internet, la limpieza no deja como repuesto una copia base que no se restaura', async (t) => {
  const ctx = await setup(t);
  const day = async (n) => {
    ctx.clock.advance(24 * 60);
    addCustomer(ctx, n);
    await ctx.service.tick();
  };
  for (let n = 1; n <= 32; n += 1) await day(n);
  ctx.drive.down = true;
  for (let n = 33; n <= 80; n += 1) await day(n);
  ctx.drive.down = false;
  await ctx.service.tick({ force: true });
  const folder = ctx.drive.folder('Principal');
  const bases = () => ctx.drive.filesIn(folder.id).filter((name) => name.startsWith('base-'));
  // Por el hueco, la base 1 y la del mes ya no se restauran hasta el final: solo la 81 es completa y nada va a la papelera.
  assert.deepEqual(bases(), ['base-000001.vcr', 'base-000031.vcr', 'base-000081.vcr']);
  for (let n = 81; n <= 115; n += 1) await day(n);
  await ctx.service.tick({ force: true });
  // Con la base del mes siguiente hay tres completas (1, 81 y 111): se van la 1 y la 31, quedan dos que se restauran.
  const kept = bases();
  assert.deepEqual(kept, ['base-000081.vcr', 'base-000111.vcr']);
  for (const name of kept) {
    const seq = Number(name.slice(5, 11));
    const out = path.join(ctx.dir, `r${seq}.db`);
    await restore({
      files: downloadFolder(ctx),
      privateKey: testKeys().privateKey,
      outFile: out,
      workDir: path.join(ctx.dir, 'w'),
      baseSeq: seq,
    });
    assert.deepEqual(businessRows(out), businessRows(ctx.c.file));
  }
});

test('con otra clave pública y ventas recientes, la copia base sale en la vuelta siguiente y nada mezcla las dos claves', async (t) => {
  const ctx = await setup(t);
  sell(ctx.c);
  ctx.drive.down = true;
  ctx.service.requestPackage();
  await ctx.service.tick();
  assert.equal(ctx.service.queue.list().length, 1);
  ctx.drive.down = false;
  const other = crypto.generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  sell(ctx.c);
  const status = await ctx.service.connect(connectArgs({ publicKeyPem: other.publicKey }));
  assert.equal(status.baseNext, true);
  await ctx.service.tick({ force: true });
  sell(ctx.c);
  ctx.service.requestPackage();
  await ctx.service.tick();
  const names = ctx.drive.filesIn(ctx.drive.folder('Principal').id);
  // El paquete 2 (clave vieja) se descartó de la cola: la copia base 3 ya lo trae.
  assert.deepEqual(names, ['base-000001.vcr', 'base-000003.vcr', 'paquete-000004.vcr']);
  const out = path.join(ctx.dir, 'nueva.db');
  await restore({ files: downloadFolder(ctx), privateKey: other.privateKey, outFile: out, workDir: path.join(ctx.dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(ctx.c.file));
  // Volver a conectar con la misma clave no pide otra copia base.
  assert.equal((await ctx.service.connect(connectArgs({ publicKeyPem: other.publicKey }))).baseNext, false);
});

test('carpeta borrada a mano con ventas recientes: nada sube a la carpeta nueva antes de su copia base', async (t) => {
  const ctx = await setup(t);
  sell(ctx.c);
  ctx.drive.down = true;
  ctx.service.requestPackage();
  await ctx.service.tick();
  ctx.drive.down = false;
  const oldFolder = ctx.drive.folder('Principal');
  ctx.drive.deleteFolder(oldFolder.id);
  await ctx.service.tick({ force: true });
  assert.equal(ctx.service.status().queueCount, 0, 'la cola de la carpeta perdida se descarta enseguida');
  sell(ctx.c);
  ctx.service.requestPackage();
  await ctx.service.tick({ force: true });
  const folder = ctx.drive.folder('Principal');
  assert.deepEqual(folder ? ctx.drive.filesIn(folder.id) : [], [], 'sin copia base no sube nada');
  ctx.clock.advance(21);
  await ctx.service.tick({ force: true });
  addCustomer(ctx, 1);
  ctx.service.requestPackage();
  await ctx.service.tick({ force: true });
  const names = ctx.drive.filesIn(ctx.drive.folder('Principal').id);
  assert.match(names[0], /^base-/);
  assert.equal(names.length, 2);
  assert.deepEqual(businessRows(await restoreFromCloud(ctx)), businessRows(ctx.c.file));
});

test('el último problema dice su tipo y se quita cuando el siguiente archivo se confirma', async (t) => {
  const ctx = await setup(t);
  ctx.drive.down = true;
  sell(ctx.c);
  ctx.service.requestPackage();
  await ctx.service.tick();
  const problem = ctx.service.status().lastProblem;
  assert.equal(problem.kind, 'network');
  assert.deepEqual(Object.keys(problem).sort(), ['kind', 'occurredAt']);
  // El detalle técnico queda en el log.
  const row = ctx.c.db.prepare('SELECT message FROM error_log WHERE screen = ? ORDER BY id DESC').get(LOG_SCREEN);
  assert.match(row.message, /^\[network\] /);
  ctx.drive.down = false;
  ctx.clock.advance(1);
  await ctx.service.tick({ force: true });
  assert.equal(ctx.service.status().lastProblem, null);
});

test('conectar sin internet lo dice enseguida, sin abrir el navegador', async (t) => {
  const ctx = await setup(t, { connect: false });
  let opened = false;
  ctx.drive.consent = async () => {
    opened = true;
  };
  ctx.drive.down = true;
  await assert.rejects(ctx.service.connect(connectArgs()), { message: CLOUD_AUTH_OFFLINE });
  assert.equal(opened, false);
  assert.equal(ctx.accounts.load(), null);
  assert.equal(ctx.service.status().lastProblem.kind, 'network');
});

test('cancelar la conexión deja de esperar el permiso y no cambia la cuenta guardada', async (t) => {
  const ctx = await setup(t);
  const before = ctx.accounts.load();
  let opened;
  ctx.drive.consent = async (url) => {
    opened = new URL(url).searchParams.get('redirect_uri');
  };
  const pending = ctx.service.connect(connectArgs({ clientId: 'otro.apps' }));
  while (!opened) await new Promise((resolve) => setTimeout(resolve, 5));
  ctx.service.cancelConnect();
  await assert.rejects(pending, (error) => error.message === CLOUD_CONNECT_CANCELLED && error.code === 'cancelled');
  assert.deepEqual(ctx.accounts.load(), before);
  await assert.rejects(fetch(`${opened}/?code=x`), 'el servidor local ya está cerrado');
  assert.deepEqual(ctx.logged, []);
});

test('una cuenta guardada que ya no se descifra cuenta como sin cuenta y se puede conectar otra vez', async (t) => {
  let broken = false;
  const fragile = {
    protect: (text) => Buffer.from(text),
    unprotect: (bytes) => {
      if (broken) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      return bytes.toString();
    },
  };
  const ctx = await setup(t, { protection: fragile });
  broken = true;
  for (let i = 0; i < 3; i += 1) {
    sell(ctx.c);
    await ctx.service.tick();
  }
  assert.equal(ctx.service.status().connected, false);
  assert.equal(ctx.c.db.prepare('SELECT count(*) FROM cloud_backup_changes').pluck().get(), 0, 'el registro de cambios no crece');
  broken = false;
  fs.writeFileSync(path.join(ctx.dir, 'cuenta', 'cuenta.bin'), 'dañado');
  assert.equal((await ctx.service.connect(connectArgs())).connected, true);
  assert.equal(ctx.service.status().connected, true);
});

test('el cajero y el administrador no pueden ver ni cambiar el respaldo externo', async (t) => {
  const { createApi } = await import('../../src/main/api.js');
  const { loginReady, preparedDb } = await import('./helpers.js');
  const calls = [];
  const spy = Object.fromEntries(
    ['status', 'connect', 'cancelConnect', 'setRateLimit', 'uploadNow', 'requestPackage'].map((name) => [name, () => calls.push(name)]),
  );
  for (const username of ['cajero', 'administrador']) {
    const ctx = await preparedDb(t);
    await loginReady(ctx.sessions, username);
    const api = createApi({ db: ctx.db, version: '0.10.0', logError: () => {}, sessions: ctx.sessions, cloudBackup: spy });
    for (const [name, args] of [
      ['cloud.status', {}],
      ['cloud.connect', connectArgs()],
      ['cloud.cancelConnect', {}],
      ['cloud.setRateLimit', { rateLimitKbps: 50 }],
      ['cloud.uploadNow', {}],
    ]) {
      assert.equal((await api.call(name, args)).code, 'forbidden', `${username} ${name}`);
    }
  }
  assert.deepEqual(calls, []);
  const ctx = await preparedDb(t);
  await loginReady(ctx.sessions, 'moises', 'clave-super-1');
  const api = createApi({ db: ctx.db, version: '0.10.0', logError: () => {}, sessions: ctx.sessions, cloudBackup: spy });
  assert.equal((await api.call('cloud.status', {})).ok, true);
  assert.deepEqual(calls, ['status']);
});
