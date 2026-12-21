import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dump, securityShop } from './security-fixture.js';

// Hallazgo de la revisión de seguridad (Fase 13): falla hasta que se corrija.
// Con recursive_triggers apagado (el valor de SQLite), el REPLACE borra la fila en conflicto sin disparar BEFORE DELETE.

test('la auditoría no se reemplaza con INSERT OR REPLACE escrito a mano', async (t) => {
  const c = await securityShop(t);
  const before = dump(c.db).audit_log;
  const first = before[0];
  let error = null;
  try {
    c.db
      .prepare('INSERT OR REPLACE INTO audit_log (id, occurred_at, username, action) VALUES (?, ?, ?, ?)')
      .run(first.id, first.occurred_at, 'otra persona', 'logout');
  } catch (caught) {
    error = caught;
  }
  assert.deepEqual(dump(c.db).audit_log, before, 'la fila de la auditoría cambió');
  assert.match(String(error?.message), /La auditoría no se puede/);
});

test('las tablas que no se borran tampoco aceptan REPLACE sobre una fila existente', async (t) => {
  const c = await securityShop(t);
  const tables = c.db
    .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%\\_no\\_delete' ESCAPE '\\' ORDER BY tbl_name")
    .pluck()
    .all();
  assert.ok(tables.length > 10);
  const replaced = [];
  for (const table of tables) {
    if (!c.db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get()) continue;
    // La misma fila otra vez: con el REPLACE se borra y se vuelve a escribir.
    try {
      c.db.prepare(`REPLACE INTO "${table}" SELECT * FROM "${table}" LIMIT 1`).run();
      replaced.push(table);
    } catch {
      // El rechazo es lo esperado.
    }
  }
  assert.deepEqual(replaced, []);
});
