import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createErrorLog, FALLBACK_LOG, toResponse, UNEXPECTED_MESSAGE, UserError } from '../../src/main/errors.js';
import { migrate } from '../../src/main/db/migrate.js';

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-err-'));
  const db = new Database(':memory:');
  migrate(db);
  t.after(() => {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const logError = createErrorLog({ getDb: () => db, dataDir, now: () => new Date('2026-11-15T20:00:00Z') });
  return { db, dataDir, logError };
}

test('guarda el error con fecha, pantalla, origen, mensaje y traza', (t) => {
  const { db, logError } = setup(t);
  const error = new Error('falló');
  logError({ source: 'renderer', screen: '#/inicio', error });
  const row = db.prepare('SELECT * FROM error_log').get();
  assert.equal(row.occurred_at, '2026-11-15T20:00:00.000Z');
  assert.equal(row.screen, '#/inicio');
  assert.equal(row.source, 'renderer');
  assert.equal(row.message, 'falló');
  assert.match(row.detail, /falló/);
  assert.equal(row.user_id, null);
});

test('acepta errores sin mensaje y corta textos enormes', (t) => {
  const { db, logError } = setup(t);
  logError({ source: 'main', error: { message: '' } });
  logError({ source: 'main', error: 'texto suelto' });
  logError({ source: 'main', error: { message: 'x'.repeat(10000), stack: 'y'.repeat(10000) } });
  const rows = db.prepare('SELECT message, detail FROM error_log ORDER BY id').all();
  assert.equal(rows[0].message, 'Error sin mensaje');
  assert.equal(rows[1].message, 'texto suelto');
  assert.equal(rows[2].message.length, 4001);
  assert.equal(rows[2].detail.length, 4001);
});

test('si la base no responde, el error va a errores.log en la carpeta de datos', (t) => {
  const { db, dataDir, logError } = setup(t);
  db.exec('DROP TABLE error_log');
  logError({ source: 'main', screen: '#/inicio', error: new Error('sin base') });
  const line = JSON.parse(fs.readFileSync(path.join(dataDir, FALLBACK_LOG), 'utf8').trim());
  assert.equal(line.message, 'sin base');
  assert.match(line.logError, /no such table/);
});

test('sin base abierta, el error va directo a errores.log', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-err-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const logError = createErrorLog({ getDb: () => null, dataDir: path.join(dataDir, 'nueva') });
  logError({ source: 'main', screen: 'inicio del programa', error: new Error('SQLITE_NOTADB') });
  const line = JSON.parse(fs.readFileSync(path.join(dataDir, 'nueva', FALLBACK_LOG), 'utf8').trim());
  assert.equal(line.message, 'SQLITE_NOTADB');
  assert.equal(line.screen, 'inicio del programa');
});

test('si tampoco se puede escribir el archivo, el error sale por la consola y la app sigue', (t) => {
  const db = new Database(':memory:');
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-err-'));
  t.after(() => {
    db.close();
    fs.rmSync(parent, { recursive: true, force: true });
  });
  // La carpeta de datos queda debajo de un archivo, así que no se puede crear.
  const blocker = path.join(parent, 'archivo');
  fs.writeFileSync(blocker, '');
  const logError = createErrorLog({ getDb: () => db, dataDir: path.join(blocker, 'datos') });
  const original = console.error;
  const printed = [];
  console.error = (line) => printed.push(line);
  try {
    logError({ source: 'main', error: new Error('perdido') });
  } finally {
    console.error = original;
  }
  assert.match(printed[0], /perdido/);
});

test('la respuesta a la pantalla nunca lleva el detalle técnico', (t) => {
  const { db, logError } = setup(t);
  assert.deepEqual(
    toResponse(() => 5, { logError }),
    { ok: true, value: 5 },
  );
  assert.deepEqual(
    toResponse(
      () => {
        throw new UserError('La cantidad tiene que ser mayor que 0.');
      },
      { logError },
    ),
    { ok: false, message: 'La cantidad tiene que ser mayor que 0.', code: null, field: null },
  );
  assert.equal(db.prepare('SELECT count(*) FROM error_log').pluck().get(), 0);
  const response = toResponse(
    () => {
      throw new Error('SQLITE_BUSY: database is locked');
    },
    { logError, screen: '#/inicio' },
  );
  assert.deepEqual(response, { ok: false, message: UNEXPECTED_MESSAGE, code: null, field: null });
  assert.equal(db.prepare('SELECT message FROM error_log').pluck().get(), 'SQLITE_BUSY: database is locked');
});

test('una función asíncrona responde con la misma forma y su error inesperado va al log', async (t) => {
  const { db, logError } = setup(t);
  assert.deepEqual(await toResponse(async () => 7, { logError }), { ok: true, value: 7 });
  assert.deepEqual(
    await toResponse(
      async () => {
        throw new UserError('Ingresar la clave.', { code: 'x', field: 'password' });
      },
      { logError },
    ),
    { ok: false, message: 'Ingresar la clave.', code: 'x', field: 'password' },
  );
  const response = await toResponse(
    async () => {
      throw new Error('falla interna');
    },
    { logError, screen: '#/usuarios', userId: 3 },
  );
  assert.equal(response.message, UNEXPECTED_MESSAGE);
  assert.deepEqual(db.prepare('SELECT user_id, screen, message FROM error_log').get(), {
    user_id: 3,
    screen: '#/usuarios',
    message: 'falla interna',
  });
});
