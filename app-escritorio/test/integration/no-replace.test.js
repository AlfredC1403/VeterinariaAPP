import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seeded } from './fixtures/report-shop.js';

const protectedTables = (db) =>
  db
    .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%\\_no\\_delete' ESCAPE '\\' ORDER BY tbl_name")
    .pluck()
    .all();

// Fase 13, seguridad: con recursive_triggers apagado, un REPLACE borraba la fila en conflicto sin disparar el BEFORE
// DELETE y la reescribía, también en la auditoría.
test('las tablas que no se borran tampoco aceptan un REPLACE escrito a mano sobre una fila existente', async (t) => {
  const c = await seeded(t);
  const tables = protectedTables(c.db);
  const withRows = tables.filter((table) => c.db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get());
  assert.ok(withRows.length >= 15, `solo ${withRows.length} tablas con filas: ${withRows.join(', ')}`);
  for (const table of withRows) {
    const before = c.db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all();
    assert.throws(
      () => c.db.prepare(`REPLACE INTO "${table}" SELECT * FROM "${table}" LIMIT 1`).run(),
      /no se puede(n)? reemplazar/,
      table,
    );
    assert.deepEqual(c.db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all(), before, table);
  }

  const first = c.db.prepare('SELECT * FROM audit_log ORDER BY id LIMIT 1').get();
  assert.throws(
    () =>
      c.db
        .prepare('INSERT OR REPLACE INTO audit_log (id, occurred_at, username, action) VALUES (?, ?, ?, ?)')
        .run(first.id, first.occurred_at, 'otra persona', 'logout'),
    /La auditoría no se puede reemplazar/,
  );
  assert.deepEqual(c.db.prepare('SELECT * FROM audit_log ORDER BY id LIMIT 1').get(), first);
});

test('cada tabla que no se borra tiene su disparador contra el REPLACE', async (t) => {
  const c = await seeded(t);
  const guarded = c.db
    .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%\\_no\\_replace' ESCAPE '\\' ORDER BY tbl_name")
    .pluck()
    .all();
  assert.deepEqual(guarded, protectedTables(c.db));
});
