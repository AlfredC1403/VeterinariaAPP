import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, seeded, uuid } from './fixtures/report-shop.js';

const protectedTables = (db) =>
  db
    .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%\\_no\\_delete' ESCAPE '\\' ORDER BY tbl_name")
    .pluck()
    .all();

const rowsOf = (db, table) => db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all();

// Los datos de los reportes más una devolución de la venta a crédito, para que sale_return_credits también tenga filas.
async function seededWithReturnCredit(t) {
  const c = await seeded(t);
  await c.at('2026-11-17T15:00:00.000Z');
  ok(c.call('cash.open', { id: uuid(), openingFundCents: 100000 }));
  ok(
    c.call('sales.return', {
      id: uuid(),
      saleId: c.s4.id,
      reason: 'No la usó',
      lines: [{ saleLineId: c.s4.lines[0].id, quantityMilli: 1000 }],
    }),
  );
  return c;
}

// Inserta una copia de la primera fila de la tabla con los cambios dados; las columnas sin cambio repiten sus valores.
const insertCopy = (db, verb, table, changes, where = '1 = 1') => {
  const row = { ...db.prepare(`SELECT * FROM "${table}" WHERE ${where} ORDER BY rowid LIMIT 1`).get(), ...changes };
  const columns = Object.keys(row);
  return db
    .prepare(
      `${verb} INTO "${table}" (${columns.map((col) => `"${col}"`).join(', ')}) VALUES (${columns.map((col) => `@${col}`).join(', ')})`,
    )
    .run(row);
};

const assertRejected = (db, table, attempt) => {
  const before = rowsOf(db, table);
  assert.throws(attempt, /no se puede(n)? reemplazar/, table);
  assert.deepEqual(rowsOf(db, table), before, table);
};

// Fase 13, seguridad: con recursive_triggers apagado, un REPLACE borraba la fila en conflicto sin disparar el BEFORE
// DELETE y la reescribía, también en la auditoría.
test('las tablas que no se borran tampoco aceptan un REPLACE escrito a mano sobre una fila existente', async (t) => {
  const c = await seededWithReturnCredit(t);
  const tables = protectedTables(c.db);
  const empty = tables.filter((table) => !c.db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get());
  assert.deepEqual(empty, []);
  for (const table of tables) {
    assertRejected(c.db, table, () => c.db.prepare(`REPLACE INTO "${table}" SELECT * FROM "${table}" LIMIT 1`).run());
  }

  const first = c.db.prepare('SELECT * FROM audit_log ORDER BY id LIMIT 1').get();
  assertRejected(c.db, 'audit_log', () =>
    c.db
      .prepare('INSERT OR REPLACE INTO audit_log (id, occurred_at, username, action) VALUES (?, ?, ?, ?)')
      .run(first.id, first.occurred_at, 'otra persona', 'logout'),
  );
});

test('un REPLACE que choca con una clave única también se rechaza, y un INSERT OR IGNORE da error', async (t) => {
  const c = await seeded(t);
  const nextSale = c.db.prepare('SELECT max(number) + 1 FROM sales').pluck().get();
  const clashes = [
    ['sales', { id: uuid(), number: nextSale }],
    ['sales', { id: uuid(), code: 'P-999999' }],
    ['cash_sessions', { id: uuid() }],
    ['sale_payments', { id: null }],
    ['sale_voids', { id: uuid() }],
    ['customers', { id: null, name: 'Otra persona' }],
  ];
  for (const [table, changes] of clashes) {
    assertRejected(c.db, table, () => insertCopy(c.db, 'INSERT OR REPLACE', table, changes));
    assertRejected(c.db, table, () => insertCopy(c.db, 'INSERT OR IGNORE', table, changes));
  }

  // Sin identidad no hay clave que choque: dos clientes pueden quedar sin ella.
  const noIdentity = { id: null, name: 'Sin identidad', identity: null, identity_key: null };
  insertCopy(c.db, 'INSERT', 'customers', noIdentity);
  insertCopy(c.db, 'INSERT OR REPLACE', 'customers', noIdentity);
  assert.equal(c.db.prepare('SELECT count(*) FROM customers WHERE identity_key IS NULL').pluck().get(), 2);
});

test('un UPDATE OR REPLACE no borra a otro cliente con la misma identidad o el mismo id', async (t) => {
  const c = await seeded(t);
  const ana = ok(c.call('customers.create', { name: 'Ana López', identity: '0801-1990-99999', creditLimitCents: 100000 }));
  const juanKey = c.db.prepare('SELECT identity_key FROM customers WHERE id = ?').pluck().get(c.juan.id);
  assertRejected(c.db, 'customers', () =>
    c.db.prepare('UPDATE OR REPLACE customers SET identity_key = ? WHERE id = ?').run(juanKey, ana.id),
  );
  assertRejected(c.db, 'customers', () => c.db.prepare('UPDATE OR REPLACE customers SET id = ? WHERE id = ?').run(c.juan.id, ana.id));

  // La edición normal de un cliente sigue funcionando, también conservando su propia identidad.
  c.db.prepare('UPDATE OR REPLACE customers SET name = ? WHERE id = ?').run('Ana María López', ana.id);
  ok(c.call('customers.update', { id: ana.id, name: 'Ana M. López', identity: '0801-1990-99999', creditLimitCents: 100000 }));
  assert.equal(c.db.prepare('SELECT name FROM customers WHERE id = ?').pluck().get(ana.id), 'Ana M. López');
});

test('cada tabla que no se borra tiene su disparador contra el REPLACE', async (t) => {
  const c = await seeded(t);
  const guarded = c.db
    .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%\\_no\\_replace' ESCAPE '\\' ORDER BY tbl_name")
    .pluck()
    .all();
  assert.deepEqual(guarded, protectedTables(c.db));
});
