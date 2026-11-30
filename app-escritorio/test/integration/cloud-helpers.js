import assert from 'node:assert/strict';
import { after } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { loginReady, openCashToday, preparedDb } from './helpers.js';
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
