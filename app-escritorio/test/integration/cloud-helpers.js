import assert from 'node:assert/strict';
import { after } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Database from 'better-sqlite3';
import { fakeClock, loginReady, openCashToday, PASSWORDS, preparedDb } from './helpers.js';
import { createApi } from '../../src/main/api.js';
import { createSessions } from '../../src/main/auth/sessions.js';
import { startFakeDrive } from './fake-drive.js';
import { createAccountStore } from '../../src/main/cloud-backup/account.js';
import { createCloudBackup } from '../../src/main/cloud-backup/service.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { generateKeyPair, loadPrivateKey } from '../../src/main/cloud-backup/envelope.js';
import { backupTables } from '../../src/main/cloud-backup/changes.js';

export const PASSPHRASE = 'frase de prueba del respaldo';
let keys = null;

// RSA de 4096 bits tarda en generarse: un par para todas las pruebas del archivo.
export function testKeys() {
  keys ??= generateKeyPair(PASSPHRASE);
  return { publicKeyPem: keys.publicKey, privateKey: loadPrivateKey(keys.privateKey, PASSPHRASE), privateKeyPem: keys.privateKey };
}

// Las carpetas se borran al terminar el archivo de pruebas: los hooks de cada prueba corren en el orden en que se
// registraron, y en Windows no se borra una base que otra conexión o el proceso del respaldo todavía tienen abierta.
const tempDirs = [];
after(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

export function tempDir(prefix = 'vetcastro-nube-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const uuid = () => crypto.randomUUID();

// Sucursal con base en archivo (WAL, como la real), la caja abierta y el cajero adentro.
export async function fileShop(t, dir, { clock } = {}) {
  const file = path.join(dir, 'veterinaria.db');
  const ctx = await preparedDb(t, { file, clock });
  ctx.db.pragma('journal_mode = WAL');
  await loginReady(ctx.sessions, 'cajero');
  openCashToday(ctx.api);
  const call = (name, args) => ok(ctx.api.call(name, args));
  const category = call('categories.create', { name: 'Medicinas' });
  const unit = call('units.create', { name: 'pastilla' });
  const product = call('products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 105,
    priceCents: 250,
  });
  call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 500_000, unitCostCents: 105, expiresOn: null });
  return { ...ctx, file, call, product };
}

// Una venta con decimales, para que los totales de la restauración tengan algo que comparar.
export function sell(c, quantityMilli = 1500) {
  const priceCents = c.product.priceCents;
  const total = Math.round((priceCents * quantityMilli) / 1000);
  return c.call('sales.create', {
    id: uuid(),
    lines: [{ itemId: c.product.id, saleUnitId: null, quantityMilli, priceCents, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: total }],
    cashReceivedCents: null,
  }).sale;
}

// Mezcla de operaciones que tocan casi todas las tablas: ventas, anulación, devolución, crédito, caja y catálogo.
export function busyDay(c, { sales = 5 } = {}) {
  const made = [];
  for (let i = 0; i < sales; i += 1) made.push(sell(c, 1000 + i * 250));
  c.call('sales.void', { id: uuid(), saleId: made[0].id, reason: 'Se marcó de más' });
  c.call('sales.return', {
    id: uuid(),
    saleId: made[1].id,
    reason: 'No le sirvió',
    lines: [{ saleLineId: made[1].lines[0].id, quantityMilli: 500 }],
  });
  const customer = c.call('customers.create', { name: `Cliente ${uuid().slice(0, 4)}`, creditLimitCents: 100_000 });
  c.call('customers.update', { id: customer.id, name: `${customer.name} Pérez`, creditLimitCents: 150_075 });
  c.call('products.update', { ...c.product, id: c.product.id, priceCents: 260 });
  c.product = c.call('products.get', { id: c.product.id });
  c.call('cash.withdraw', { id: uuid(), amountCents: 505, reason: 'Agua' });
  return made;
}

// Todas las filas de las tablas que respalda la nube, para comparar dos bases fila por fila.
export function businessRows(file) {
  const db = new Database(file, { readonly: true });
  try {
    return Object.fromEntries(backupTables(db).map((table) => [table, db.prepare(`SELECT * FROM "${table}" ORDER BY 1`).all()]));
  } finally {
    db.close();
  }
}

const identity = { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() };

// Sucursal con la nube de mentira. El reloj es virtual: sleep lo adelanta en vez de esperar, así se mide la
// velocidad de subida sin que la prueba tarde.
export async function cloudShop(t, { connect = true, protection = identity, realTime = false, fetch } = {}) {
  // Se registra antes que la base para que el respaldo se detenga antes de cerrarla.
  const services = [];
  t.after(() => Promise.all(services.map((service) => service.stop())));
  const dir = tempDir();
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
      fetch,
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

export const connectArgs = (extra = {}) => ({
  clientId: 'cliente.apps',
  clientSecret: 'secreto',
  publicKeyPem: testKeys().publicKeyPem,
  ...extra,
});

// Baja lo vigente de la carpeta de la sucursal, como haría Moises. Devuelve las rutas de los archivos.
export function downloadFolder(ctx, folder = ctx.drive.folder('Principal')) {
  const out = path.join(ctx.dir, `descarga-${crypto.randomUUID()}`);
  fs.mkdirSync(out);
  for (const f of ctx.drive.files.values())
    if (f.parents.includes(folder.id) && !f.trashed) fs.writeFileSync(path.join(out, f.name), f.data);
  return fs.readdirSync(out).map((name) => path.join(out, name));
}

// Descarga la carpeta de la sucursal y restaura en una base nueva.
export async function restoreFromCloud(ctx) {
  const db = path.join(ctx.dir, `restaurada-${crypto.randomUUID()}.db`);
  await restore({ files: downloadFolder(ctx), privateKey: testKeys().privateKey, outFile: db, workDir: path.join(ctx.dir, 'trabajo') });
  return db;
}

// Compara dos bases tabla por tabla. Si difieren, dice la tabla, cuántas filas tiene cada una y la primera fila
// distinta, en vez de volcar miles de filas.
export function assertSameRows(actualFile, expectedFile) {
  const actual = businessRows(actualFile);
  const expected = businessRows(expectedFile);
  assert.deepEqual(Object.keys(actual), Object.keys(expected));
  for (const [table, rows] of Object.entries(expected)) {
    const got = actual[table];
    const at = rows.findIndex((row, i) => !isDeepStrictEqual(got[i], row));
    if (at === -1 && got.length === rows.length) continue;
    const index = at === -1 ? rows.length : at;
    const show = (row) => (row === undefined ? 'nada' : JSON.stringify(row).slice(0, 300));
    assert.fail(
      `${table}: ${got.length} filas restauradas y ${rows.length} en la base; fila ${index}: ${show(got[index])} en vez de ${show(rows[index])}`,
    );
  }
}

const HOUR = 60;
const DAY = 24 * HOUR;
const CASHIER_PASSWORD = `${PASSWORDS.cajero}-nueva`;
// Pantallas que el cajero abre cada día: ninguna puede fallar, con o sin nube.
const SCREENS = [
  ['cash.status', {}],
  ['cash.list', {}],
  ['sales.summary', {}],
  ['sales.list', {}],
  ['inventory.summary', {}],
  ['inventory.list', {}],
  ['customers.list', {}],
];

// La app de verdad: la capa de datos avisa al respaldo en cada cierre de caja. La sesión no vence por inactividad:
// entrar de nuevo cada pocas horas solo haría más lenta la prueba.
export function appWithCloud(ctx) {
  const appLogged = [];
  const sessions = createSessions({ db: ctx.c.db, now: ctx.clock.now, idleMinutes: 365 * DAY });
  const api = createApi({
    db: ctx.c.db,
    version: '1.0.0',
    logError: (entry) => appLogged.push(entry),
    sessions,
    cloudBackup: ctx.service,
    now: ctx.clock.now,
  });
  const call = async (name, args) => {
    if (!sessions.status().user) await sessions.login({ username: 'cajero', password: CASHIER_PASSWORD });
    const response = api.call(name, args);
    assert.equal(response.ok, true, `${name}: ${response.message}`);
    return response.value;
  };
  return { call, appLogged };
}

// Un día de la sucursal: abre a las 08:00, recibe mercadería, vende con decimales, fía, recibe un abono, saca para
// gastos y cierra a las 18:00. El respaldo da vueltas durante el día y después del cierre.
export async function businessDay(ctx, app, day, customer) {
  const { clock } = ctx;
  const start = new Date('2026-11-15T14:00:00.000Z').getTime() + (day - 1) * DAY * 60_000;
  clock.advance((start - clock.now().getTime()) / 60_000);
  for (const [name, args] of SCREENS) await app.call(name, args);
  if ((await app.call('cash.status')).state === 'none') await app.call('cash.open', { id: uuid(), openingFundCents: 0 });
  const product = await app.call('products.get', { id: ctx.c.product.id });
  await app.call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 12_500, unitCostCents: 105, expiresOn: null });
  for (let i = 0; i < 4; i += 1) {
    const quantityMilli = 750 + ((day * 7 + i * 13) % 20) * 125;
    const total = Math.round((product.priceCents * quantityMilli) / 1000);
    await app.call('sales.create', {
      id: uuid(),
      lines: [{ itemId: product.id, saleUnitId: null, quantityMilli, priceCents: product.priceCents, discount: null }],
      totalDiscount: null,
      payments: [{ method: i === 3 ? 'card' : 'cash', amountCents: total }],
      cashReceivedCents: null,
    });
    clock.advance(HOUR);
    if (i === 1) await ctx.service.tick();
  }
  await app.call('sales.create', {
    id: uuid(),
    lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: 1500, priceCents: product.priceCents, discount: null }],
    totalDiscount: null,
    payments: [],
    cashReceivedCents: null,
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  await app.call('credit.pay', { id: uuid(), customerId: customer.id, payments: [{ method: 'cash', amountCents: 125 }] });
  await app.call('cash.withdraw', { id: uuid(), amountCents: 250, reason: 'Agua' });
  clock.advance(5 * HOUR);
  await ctx.service.tick();
  const expected = (await app.call('cash.status')).session.summary.expectedCashCents;
  await app.call('cash.close', { id: uuid(), countedCashCents: expected });
  await ctx.service.tick();
}
