import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { migrate } from '../../src/main/db/migrate.js';
import { runSetup } from '../../src/main/auth/sessions.js';
import { createCatalogEntry } from '../../src/main/catalog.js';
import { createProduct } from '../../src/main/items.js';
import { registerEntry } from '../../src/main/inventory.js';
import { openCash } from '../../src/main/cash.js';
import { PASSWORDS } from './helpers.js';

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sale-interrupted.js');

test('matar el proceso a mitad del guardado de una venta no deja nada a medias', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-venta-'));
  // Windows suelta el archivo un momento después de matar el proceso.
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 'veterinaria.db');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  migrate(db);
  await runSetup(db, {
    branchName: 'Principal',
    superadminUsername: 'moises',
    superadminPassword: PASSWORDS.superadmin,
    adminPassword: PASSWORDS.administrador,
    cashierPassword: PASSWORDS.cajero,
  });
  const row = db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get();
  const actor = { ...row, active: true };
  const category = createCatalogEntry(db, 'category', actor, { name: 'Medicinas' });
  const unit = createCatalogEntry(db, 'unit', actor, { name: 'pastilla' });
  const product = createProduct(db, actor, {
    code: 'MED-001',
    name: 'Meloxicam',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 250,
  });
  registerEntry(db, actor, { id: crypto.randomUUID(), itemId: product.id, quantityMilli: 1000, unitCostCents: 100, expiresOn: null });
  openCash(db, actor, { id: crypto.randomUUID(), openingFundCents: 0 });
  db.close();

  const sale = {
    id: crypto.randomUUID(),
    // Más de lo que hay: también entra la venta sin existencia, que tiene que desaparecer con lo demás.
    lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: 3000, priceCents: 250, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 750 }],
    cashReceivedCents: null,
  };
  const child = spawn(process.execPath, [CHILD, file, JSON.stringify(sale), JSON.stringify(actor)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => String(chunk).includes('guardando') && resolve());
    child.on('exit', () => reject(new Error('El proceso terminó antes de llegar a los pagos')));
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  child.kill('SIGKILL');
  await exited;

  const after = new Database(file);
  try {
    for (const table of ['sales', 'sale_lines', 'sale_payments'])
      assert.equal(after.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), 0, table);
    assert.equal(after.prepare("SELECT count(*) FROM inventory_operations WHERE kind != 'entry'").pluck().get(), 0);
    assert.equal(after.prepare('SELECT count(*) FROM lots').pluck().get(), 1);
    assert.equal(after.prepare('SELECT sum(qty_milli) FROM inventory_movements').pluck().get(), 1000);
    assert.equal(after.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    after.close();
  }
});
