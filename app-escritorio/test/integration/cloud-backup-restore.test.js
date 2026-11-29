import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { busyDay, businessRows, fileShop, sell, tempDir, testKeys } from './cloud-helpers.js';
import { createQueue, itemName } from '../../src/main/cloud-backup/queue.js';
import { baseDue, discardChanges, makeBase, makePackage, readState } from '../../src/main/cloud-backup/local.js';
import { backupTables, pendingChanges, readPackage, applyPackage } from '../../src/main/cloud-backup/changes.js';
import { openFile, readHeader } from '../../src/main/cloud-backup/envelope.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { readMigrations } from '../../src/main/db/migrate.js';

async function branch(t) {
  const dir = tempDir(t);
  const c = await fileShop(t, dir);
  const queue = createQueue(path.join(dir, 'cola'));
  const { publicKeyPem, privateKey } = testKeys();
  const local = { db: c.db, queue, publicKeyPem };
  return { c, dir, queue, local, privateKey };
}

const files = (queue) => queue.list().map((item) => queue.file(item.name));

test('copia base más paquetes restaura una base idéntica: mismas filas y mismos totales', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  assert.equal(await makeBase(local), itemName('base', 1));
  busyDay(c);
  assert.equal(await makePackage(local), itemName('paquete', 2));
  assert.equal(pendingChanges(c.db), 0);
  busyDay(c, { sales: 3 });
  // Una venta entre armar el paquete y la copia mensual: queda en la copia y en el paquete siguiente.
  await makePackage(local);
  sell(c, 333);
  await makeBase(local);
  busyDay(c, { sales: 2 });
  await makePackage(local);

  const out = path.join(dir, 'restaurada.db');
  const result = await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'trabajo') });
  assert.equal(result.base.seq, 4);
  assert.deepEqual(
    result.packages.map((p) => p.seq),
    [5],
  );
  assert.deepEqual(businessRows(out), businessRows(c.file));

  // También desde la copia base vieja, con todos sus paquetes.
  const fromOld = path.join(dir, 'desde-la-vieja.db');
  const old = await restore({ files: files(queue), privateKey, outFile: fromOld, workDir: path.join(dir, 'trabajo'), baseSeq: 1 });
  assert.deepEqual(
    old.packages.map((p) => p.seq),
    [2, 3, 5],
  );
  assert.deepEqual(businessRows(fromOld), businessRows(c.file));
});

test('la base restaurada abre con sus disparadores y su estado listo para seguir numerando', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  await makePackage(local);
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'trabajo') });

  const restored = new Database(out);
  t.after(() => restored.close());
  const triggers = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").pluck().all();
  assert.deepEqual(triggers(restored), triggers(c.db));
  assert.throws(() => restored.prepare('DELETE FROM sales').run(), /no se pueden borrar/);
  assert.equal(restored.prepare('SELECT count(*) FROM cloud_backup_changes').pluck().get(), 0);
  const state = readState(restored);
  assert.equal(state.nextSeq, 3);
  assert.equal(state.needsBase, true);
  assert.equal(state.installId, readState(c.db).installId);
});

test('un archivo cambiado o una clave equivocada no restauran nada', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const name = await makePackage(local);
  const file = queue.file(name);
  const bytes = fs.readFileSync(file);
  bytes[bytes.length - 40] ^= 0xff;
  fs.writeFileSync(file, bytes);
  const out = path.join(dir, 'restaurada.db');
  await assert.rejects(restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'trabajo') }), /auth|decrypt/i);
  assert.equal(fs.existsSync(out), false);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'trabajo')), []);
});

test('si falta un paquete, la restauración lo dice y no deja una base incompleta', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  for (let i = 0; i < 3; i += 1) {
    sell(c);
    await makePackage(local);
  }
  const all = files(queue).filter((file) => !file.endsWith(itemName('paquete', 3)));
  const out = path.join(dir, 'restaurada.db');
  await assert.rejects(restore({ files: all, privateKey, outFile: out, workDir: path.join(dir, 'trabajo') }), /Faltan los paquetes 3/);
  assert.equal(fs.existsSync(out), false);
});

test('los archivos de dos computadoras no se mezclan al restaurar', async (t) => {
  const a = await branch(t);
  const b = await branch(t);
  await makeBase(a.local);
  await makeBase(b.local);
  const out = path.join(a.dir, 'restaurada.db');
  await assert.rejects(
    restore({ files: [...files(a.queue), ...files(b.queue)], privateKey: a.privateKey, outFile: out, workDir: path.join(a.dir, 'w') }),
    /2 computadoras/,
  );
});

test('aplicar dos veces el mismo paquete deja la base igual', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const name = await makePackage(local);
  const base = path.join(dir, 'base.db');
  await openFile({ file: queue.file(itemName('base', 1)), outFile: base, privateKey });
  const json = path.join(dir, 'paquete.json');
  await openFile({ file: queue.file(name), outFile: json, privateKey });
  const payload = JSON.parse(fs.readFileSync(json, 'utf8'));
  const db = new Database(base);
  db.pragma('foreign_keys = OFF');
  for (const { name: trigger } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all())
    db.exec(`DROP TRIGGER "${trigger}"`);
  applyPackage(db, payload);
  applyPackage(db, payload);
  db.close();
  assert.deepEqual(businessRows(base), businessRows(c.file));
});

test('el paquete cifra todo: en el archivo no se lee ningún dato del negocio', async (t) => {
  const { c, queue, local } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const name = await makePackage(local);
  const raw = fs.readFileSync(queue.file(name)).toString('latin1');
  assert.ok(!raw.includes('Meloxicam'));
  assert.ok(!raw.includes('Agua'));
  const { header } = await readHeader(queue.file(name));
  assert.deepEqual(Object.keys(header).sort(), ['createdAt', 'format', 'installId', 'iv', 'kind', 'schemaVersion', 'seq', 'wrappedKey']);
});

test('sin cambios no arma paquete, salvo uno al día para saber que la sucursal sigue subiendo', async (t) => {
  const { c, local } = await branch(t);
  const day = new Date('2026-11-15T15:00:00.000Z');
  await makeBase({ ...local, now: day });
  assert.ok(await makePackage({ ...local, now: day }));
  assert.equal(await makePackage({ ...local, now: new Date(day.getTime() + 60_000) }), null);
  assert.ok(await makePackage({ ...local, now: new Date(day.getTime() + 25 * 3600_000) }));
  sell(c);
  assert.ok(await makePackage({ ...local, now: new Date(day.getTime() + 26 * 3600_000) }));
});

test('toca copia base al empezar, al mes, si se pidió y si cambió la estructura de la base', async (t) => {
  const { c, local } = await branch(t);
  const day = new Date('2026-11-15T15:00:00.000Z');
  assert.equal(baseDue(c.db, day), true);
  await makeBase({ ...local, now: day });
  assert.equal(baseDue(c.db, new Date(day.getTime() + 29 * 86_400_000)), false);
  assert.equal(baseDue(c.db, new Date(day.getTime() + 30 * 86_400_000)), true);
  c.db.prepare('UPDATE cloud_backup_state SET base_schema = base_schema - 1').run();
  assert.equal(baseDue(c.db, day), true);
  await makeBase({ ...local, now: day });
  discardChanges(c.db);
  assert.equal(baseDue(c.db, day), true);
});

test('cada tabla del negocio anota sus cambios para el respaldo, también las que se agreguen después', async (t) => {
  const { c } = await branch(t);
  const triggers = new Set(c.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").pluck().all());
  for (const table of backupTables(c.db)) {
    for (const event of ['insert', 'update', 'delete']) {
      assert.ok(triggers.has(`${table}_cloud_${event}`), `Falta ${table}_cloud_${event}: una migración nueva tiene que crearlo`);
    }
  }
  assert.ok(readMigrations().length >= 13);
});

test('el paquete lee las filas como están al armarlo, en orden del último cambio', async (t) => {
  const { c } = await branch(t);
  c.db.prepare('DELETE FROM cloud_backup_changes').run();
  const sale = sell(c);
  c.call('sales.void', { id: crypto.randomUUID(), saleId: sale.id, reason: 'Error' });
  const { payload } = readPackage(c.db);
  const tables = payload.operations.map(([table]) => table);
  assert.ok(tables.indexOf('sales') < tables.indexOf('sale_voids'));
  assert.ok(payload.operations.every(([, kind]) => kind === 'u'));
  assert.equal(payload.check.sales.rows, 1);
});

test('los scripts de Moises crean las claves y restauran desde una carpeta de archivos descargados', async (t) => {
  const { c, dir, queue } = await branch(t);
  const run = (script, args) =>
    spawnSync(process.execPath, [path.join('herramientas', 'respaldo', script), ...args], {
      encoding: 'utf8',
      env: { ...process.env, VETCASTRO_FRASE: 'frase larga de Moises' },
    });
  const keysDir = path.join(dir, 'claves');
  const created = run('generar-claves.js', ['--carpeta', keysDir]);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(run('generar-claves.js', ['--carpeta', keysDir]).status, 1, 'no reemplaza una clave privada que ya existe');

  const publicKeyPem = fs.readFileSync(path.join(keysDir, 'clave-publica.pem'), 'utf8');
  await makeBase({ db: c.db, queue, publicKeyPem });
  busyDay(c);
  await makePackage({ db: c.db, queue, publicKeyPem });
  const out = path.join(dir, 'restaurada.db');
  const restored = run('restaurar.js', ['--carpeta', queue.dir, '--clave', path.join(keysDir, 'clave-privada.pem'), '--salida', out]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.match(restored.stdout, /Copia base 1 .* más 1 paquetes/);
  assert.deepEqual(businessRows(out), businessRows(c.file));
  assert.equal(fs.existsSync(`${out}.trabajo`), false);
  assert.equal(run('restaurar.js', ['--carpeta', queue.dir]).status, 2);
});
