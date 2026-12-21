import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { busyDay, businessRows, fileShop, sell, tempDir, testKeys } from './cloud-helpers.js';
import { createQueue, itemName } from '../../src/main/cloud-backup/queue.js';
import { baseDue, discardChanges, dropUnrecorded, makeBase, makePackage, readState } from '../../src/main/cloud-backup/local.js';
import { backupTables, pendingChanges, readPackage, applyPackage } from '../../src/main/cloud-backup/changes.js';
import { openFile, readHeader, sealFile } from '../../src/main/cloud-backup/envelope.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { readMigrations } from '../../src/main/db/migrate.js';

async function branch(t) {
  const dir = tempDir();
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

test('la base restaurada abre con sus disparadores y empieza su propia numeración', async (t) => {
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
  assert.equal(state.nextSeq, 1);
  assert.equal(state.needsBase, true);
  assert.equal(state.baseSeq, null);
  assert.match(state.installId, /^[0-9a-f]{32}$/);
  assert.notEqual(state.installId, readState(c.db).installId);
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
  await assert.rejects(
    restore({ files: all, privateKey, outFile: out, workDir: path.join(dir, 'trabajo') }),
    /Falta el paquete 3 \(hay 1 archivos/,
  );
  assert.equal(fs.existsSync(out), false);
});

test('los archivos de otra computadora en la misma carpeta no se mezclan al restaurar', async (t) => {
  const a = await branch(t);
  const b = await branch(t);
  await makeBase(b.local);
  await makeBase(a.local);
  busyDay(a.c);
  await makePackage(a.local);
  sell(b.c);
  await makePackage(b.local);
  const out = path.join(a.dir, 'restaurada.db');
  const result = await restore({
    files: [...files(a.queue), ...files(b.queue)],
    privateKey: a.privateKey,
    outFile: out,
    workDir: path.join(a.dir, 'w'),
  });
  assert.equal(result.base.installId, readState(a.c.db).installId);
  assert.deepEqual(businessRows(out), businessRows(a.c.file));
});

test('dos archivos distintos con el mismo número no se restauran; el mismo archivo repetido sí', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const name = await makePackage(local);
  const copy = path.join(dir, 'repetido.vcr');
  fs.copyFileSync(queue.file(name), copy);
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: [...files(queue), copy], privateKey, outFile: out, workDir: path.join(dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(c.file));

  // Lo que dejaría un corte de luz entre guardar el paquete y anotarlo: otro paquete con el mismo número.
  c.db.prepare('UPDATE cloud_backup_state SET next_seq = next_seq - 1').run();
  fs.renameSync(queue.file(name), path.join(dir, 'viejo.vcr'));
  sell(c);
  await makePackage(local);
  await assert.rejects(
    restore({
      files: [...files(queue), path.join(dir, 'viejo.vcr')],
      privateKey,
      outFile: path.join(dir, 'otra.db'),
      workDir: path.join(dir, 'w'),
    }),
    /dos archivos distintos con el número 2/,
  );
});

test('un paquete guardado pero no anotado se descarta al arrancar y sus cambios salen en el siguiente', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const pending = c.db.prepare('SELECT * FROM cloud_backup_changes').all();
  const name = await makePackage(local);
  // Como si se hubiera cortado la luz justo después de guardar el archivo: el estado y el registro siguen como antes.
  c.db.prepare('UPDATE cloud_backup_state SET next_seq = next_seq - 1').run();
  const insert = c.db.prepare('INSERT INTO cloud_backup_changes (id, table_name, row_key) VALUES (?, ?, ?)');
  for (const row of pending) insert.run(row.id, row.table_name, row.row_key);
  dropUnrecorded(c.db, queue);
  assert.equal(fs.existsSync(queue.file(name)), false);
  assert.equal(await makePackage(local), name);
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(c.file));
});

test('si falla anotar un archivo ya sellado, se quita de la cola y su número sale en el siguiente sin repetirse', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  sell(c);
  // Un fallo al escribir el estado justo después de sellar el archivo.
  c.db.exec("CREATE TEMP TRIGGER falla BEFORE UPDATE OF next_seq ON cloud_backup_state BEGIN SELECT RAISE(ABORT, 'disco lleno'); END");
  await assert.rejects(makePackage(local), /disco lleno/);
  await assert.rejects(makeBase(local), /disco lleno/);
  assert.deepEqual(
    queue.list().map((item) => item.name),
    [itemName('base', 1)],
  );
  c.db.exec('DROP TRIGGER falla');
  sell(c);
  assert.equal(await makePackage(local), itemName('paquete', 2));
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(c.file));
});

test('si la copia base falla a medias, no deja el temporal ni su -journal en la cola', async (t) => {
  const { c, queue, local } = await branch(t);
  // db.backup que se corta después de escribir el temporal y su -journal.
  const db = new Proxy(c.db, {
    get(target, prop) {
      if (prop === 'backup')
        return async (dest) => {
          fs.writeFileSync(dest, 'a medias');
          fs.writeFileSync(`${dest}-journal`, 'a medias');
          throw new Error('sin espacio');
        };
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  await assert.rejects(makeBase({ ...local, db }), /sin espacio/);
  assert.deepEqual(fs.readdirSync(queue.dir), []);
});

// Un -journal con páginas de otra base, como el que deja una restauración cortada mientras escribía.
function hotJournal(dir) {
  const file = path.join(dir, 'otra.db');
  const db = new Database(file);
  db.pragma('journal_mode = DELETE');
  db.exec('CREATE TABLE t (x)');
  const insert = db.prepare('INSERT INTO t VALUES (?)');
  db.transaction(() => {
    for (let i = 0; i < 2000; i += 1) insert.run(`${'x'.repeat(100)}${i}`);
  })();
  // Sin sync, el encabezado del -journal cuenta todas sus páginas, como uno que quedó a medias.
  db.pragma('synchronous = OFF');
  db.pragma('cache_size = 10');
  db.exec("BEGIN; UPDATE t SET x = x || 'y'");
  const journal = fs.readFileSync(`${file}-journal`);
  db.exec('ROLLBACK');
  db.close();
  return journal;
}

test('una restauración cortada no daña la siguiente: su -journal sobrante no se aplica a la copia nueva', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  await makePackage(local);
  const workDir = path.join(dir, 'trabajo');
  fs.mkdirSync(workDir);
  fs.writeFileSync(path.join(workDir, 'restaurando.db'), 'a medias');
  fs.writeFileSync(path.join(workDir, 'restaurando.db-journal'), hotJournal(dir));

  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir });
  assert.deepEqual(businessRows(out), businessRows(c.file));
  assert.deepEqual(fs.readdirSync(workDir), []);
});

test('si la copia base no se puede descifrar, no deja el temporal ni el -journal de una restauración cortada', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  const name = await makeBase(local);
  busyDay(c);
  await makePackage(local);
  const bytes = fs.readFileSync(queue.file(name));
  bytes[bytes.length - 40] ^= 0xff;
  fs.writeFileSync(queue.file(name), bytes);
  const workDir = path.join(dir, 'trabajo');
  fs.mkdirSync(workDir);
  fs.writeFileSync(path.join(workDir, 'restaurando.db-journal'), hotJournal(dir));
  for (const name of ['restaurando.db.tmp', 'paquete.json', 'paquete.json.tmp']) fs.writeFileSync(path.join(workDir, name), 'a medias');
  await assert.rejects(restore({ files: files(queue), privateKey, outFile: path.join(dir, 'r.db'), workDir }), /dañado o incompleto/);
  assert.deepEqual(fs.readdirSync(workDir), []);
});

test('un paquete que se descifra pero no se puede leer no queda descifrado en la carpeta de trabajo', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  const name = await makePackage(local);
  const file = queue.file(name);
  const meta = (await readHeader(file)).header;
  fs.rmSync(file);
  await sealFile({ source: Buffer.from('{"ventas": ['), file, meta, publicKeyPem: local.publicKeyPem });
  const workDir = path.join(dir, 'trabajo');
  await assert.rejects(restore({ files: files(queue), privateKey, outFile: path.join(dir, 'r.db'), workDir }), SyntaxError);
  assert.deepEqual(fs.readdirSync(workDir), []);
});

test('paquetes y copias base pedidos a la vez se arman de a uno, con números distintos', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  sell(c);
  const first = makePackage(local);
  sell(c);
  const results = await Promise.all([first, makePackage(local), makeBase(local), makePackage(local)]);
  // El segundo paquete ya no tiene cambios: el primero se los llevó todos.
  assert.deepEqual(results, [itemName('paquete', 2), null, itemName('base', 3), null]);
  assert.deepEqual(
    queue.list().map((item) => item.seq),
    [1, 2, 3],
  );
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'w'), baseSeq: 1 });
  assert.deepEqual(businessRows(out), businessRows(c.file));
});

test('un código de producto que pasa de un producto a otro se restaura sin chocar', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  const a = c.product;
  c.call('products.update', { ...a, code: 'MED-002' });
  const b = c.call('products.create', { ...a, id: undefined, code: 'MED-001', name: 'Otro producto' });
  c.call('products.update', { ...c.call('products.get', { id: a.id }), priceCents: 275 });
  assert.ok(b.id);
  await makePackage(local);
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(c.file));
});

test('después de una actualización de la base, el paquete se vuelve copia base y la restauración no los mezcla', async (t) => {
  const { c, dir, queue, local, privateKey } = await branch(t);
  await makeBase(local);
  busyDay(c);
  await makePackage(local);
  // Lo que haría una migración nueva: otra versión en schema_migrations.
  c.db.prepare("INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (99, '099_prueba.sql', 'x', 'ahora')").run();
  sell(c);
  assert.equal(await makePackage(local), itemName('base', 3));
  sell(c);
  await makePackage(local);
  const old = await restore({
    files: files(queue),
    privateKey,
    outFile: path.join(dir, 'vieja.db'),
    workDir: path.join(dir, 'w'),
    baseSeq: 1,
  });
  assert.deepEqual(
    old.packages.map((p) => p.seq),
    [2],
  );
  const out = path.join(dir, 'restaurada.db');
  await restore({ files: files(queue), privateKey, outFile: out, workDir: path.join(dir, 'w') });
  assert.deepEqual(businessRows(out), businessRows(c.file));
});

test('un archivo truncado o con un encabezado dañado se rechaza', async (t) => {
  const { dir, queue, local } = await branch(t);
  const name = await makeBase(local);
  const short = path.join(dir, 'corto.vcr');
  fs.writeFileSync(short, fs.readFileSync(queue.file(name)).subarray(0, 6));
  await assert.rejects(readHeader(short), /no es un archivo del respaldo/);
  const huge = Buffer.from(fs.readFileSync(queue.file(name)));
  huge.writeUInt32BE(0xffffffff, 4);
  fs.writeFileSync(short, huge);
  await assert.rejects(readHeader(short), /encabezado dañado/);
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
  assert.match(restored.stdout, /Copia base 1 .* más 1 paquete\.$/m);
  assert.deepEqual(businessRows(out), businessRows(c.file));
  assert.equal(fs.existsSync(`${out}.trabajo`), false);
  assert.equal(run('restaurar.js', ['--carpeta', queue.dir]).status, 2);

  // Los fallos dicen qué pasó, sin traza, y no dejan la carpeta de trabajo.
  const key = path.join(keysDir, 'clave-privada.pem');
  const fail = (args, env = {}) =>
    spawnSync(process.execPath, [path.join('herramientas', 'respaldo', 'restaurar.js'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, VETCASTRO_FRASE: 'frase larga de Moises', ...env },
    });
  const other = path.join(dir, 'otra.db');
  const wrong = fail(['--carpeta', queue.dir, '--clave', key, '--salida', other], { VETCASTRO_FRASE: 'otra frase cualquiera' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /^No se pudo terminar: la frase no corresponde a la clave privada/);
  assert.doesNotMatch(wrong.stderr, /\n\s+at /);
  const empty = path.join(dir, 'vacia');
  fs.mkdirSync(empty);
  assert.match(fail(['--carpeta', empty, '--clave', key, '--salida', other]).stderr, /no hay archivos \.vcr/);
  const noKey = fail(['--carpeta', queue.dir, '--clave', path.join(dir, 'no-existe.pem'), '--salida', other]);
  assert.match(noKey.stderr, /^No se pudo terminar: no existe el archivo de la clave .*no-existe\.pem\.$/m);
  assert.match(fail(['--carpeta', queue.dir, '--clave', key, '--salida', other, '--base', 'abc']).stderr, /--base lleva el número/);
  const damaged = path.join(dir, 'dañada');
  fs.mkdirSync(damaged);
  for (const item of queue.list()) fs.copyFileSync(queue.file(item.name), path.join(damaged, item.name));
  const last = path.join(damaged, queue.list().at(-1).name);
  fs.truncateSync(last, fs.statSync(last).size - 30);
  const broken = fail(['--carpeta', damaged, '--clave', key, '--salida', other]);
  assert.match(broken.stderr, /paquete-000002\.vcr está dañado o incompleto/);
  assert.equal(fs.existsSync(`${other}.trabajo`), false);
  assert.equal(fs.existsSync(other), false);
});
