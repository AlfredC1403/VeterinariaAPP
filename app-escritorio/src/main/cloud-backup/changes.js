// Tablas que no viajan en los paquetes de cambios (ver la migración 013).
const NOT_IN_PACKAGES = new Set(['error_log', 'login_attempts', 'schema_migrations', 'cloud_backup_changes', 'cloud_backup_state']);
const AMOUNT_COLUMN = /_(cents|milli)$/;

export function backupTables(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .pluck()
    .all()
    .filter((name) => !NOT_IN_PACKAGES.has(name));
}

function quote(name) {
  return `"${name.replace(/"/g, '""')}"`;
}

function tableInfo(db, table) {
  const columns = db.pragma(`table_info(${quote(table)})`);
  const pk = columns.filter((c) => c.pk);
  if (pk.length !== 1) throw new Error(`La tabla ${table} necesita una sola columna de llave para el respaldo`);
  return { columns: columns.map((c) => c.name), key: pk[0].name };
}

// El paquete va en JSON: un BLOB viaja como { b64 }.
function encodeValue(value) {
  return Buffer.isBuffer(value) ? { b64: value.toString('base64') } : value;
}

function decodeValue(value) {
  return value !== null && typeof value === 'object' ? Buffer.from(value.b64, 'base64') : value;
}

export function schemaVersion(db) {
  return db.prepare('SELECT max(version) FROM schema_migrations').pluck().get() ?? 0;
}

// Filas y totales de cada tabla: la restauración termina comparando estos números con los del último paquete.
export function tableCheck(db) {
  const check = {};
  for (const table of backupTables(db)) {
    const amounts = tableInfo(db, table).columns.filter((c) => AMOUNT_COLUMN.test(c));
    const select = ['count(*) AS rows', ...amounts.map((c) => `coalesce(sum(${quote(c)}), 0) AS ${quote(c)}`)].join(', ');
    const row = db.prepare(`SELECT ${select} FROM ${quote(table)}`).get();
    check[table] = row;
  }
  return check;
}

export function pendingChanges(db) {
  return db.prepare('SELECT count(*) FROM cloud_backup_changes').pluck().get();
}

// Arma el paquete con las filas que cambiaron desde el anterior, leídas como están ahora. Una fila que ya no existe
// viaja como borrada. Lee todo dentro de una transacción para que filas y totales sean del mismo momento.
// Devuelve el contenido y lastChangeId, para borrar del registro solo lo que entró en el paquete.
export function readPackage(db) {
  const read = db.transaction(() => {
    const lastChangeId = db.prepare('SELECT max(id) FROM cloud_backup_changes').pluck().get() ?? 0;
    const touched = db
      .prepare(
        `SELECT table_name, row_key, max(id) AS last FROM cloud_backup_changes WHERE id <= ?
         GROUP BY table_name, row_key ORDER BY last`,
      )
      .all(lastChangeId);
    const infos = new Map();
    const statements = new Map();
    const operations = [];
    for (const { table_name: table, row_key: key } of touched) {
      if (!infos.has(table)) {
        const info = tableInfo(db, table);
        infos.set(table, info);
        statements.set(
          table,
          db.prepare(`SELECT ${info.columns.map(quote).join(', ')} FROM ${quote(table)} WHERE ${quote(info.key)} = ?`).raw(),
        );
      }
      const row = statements.get(table).get(key);
      operations.push(row ? [table, 'u', row.map(encodeValue)] : [table, 'd', encodeValue(key)]);
    }
    const tables = Object.fromEntries([...infos].map(([table, info]) => [table, info]));
    return { lastChangeId, payload: { schemaVersion: schemaVersion(db), tables, operations, check: tableCheck(db) } };
  });
  // Solo lee: deferred, para no frenar las ventas mientras arma un paquete grande.
  return read.deferred();
}

export function forgetChanges(db, lastChangeId) {
  db.prepare('DELETE FROM cloud_backup_changes WHERE id <= ?').run(lastChangeId);
}

// Aplica un paquete a la base que se está restaurando. Primero quita todas las filas que trae y después pone las que
// existen, con su último valor: así un valor único que pasó de una fila a otra no choca, y aplicar dos veces el mismo
// paquete deja lo mismo. La base no debe tener disparadores ni revisar referencias mientras tanto (ver restore.js).
export function applyPackage(db, payload) {
  if (payload.schemaVersion !== schemaVersion(db)) {
    throw new Error(`El paquete es de la versión ${payload.schemaVersion} de la base y la copia de la ${schemaVersion(db)}`);
  }
  const inserts = new Map();
  const deletes = new Map();
  for (const [table, { columns, key }] of Object.entries(payload.tables)) {
    const current = tableInfo(db, table);
    if (current.columns.join(',') !== columns.join(',')) throw new Error(`Las columnas de ${table} no coinciden con las del paquete`);
    const keyIndex = columns.indexOf(key);
    inserts.set(table, {
      keyIndex,
      statement: db.prepare(`INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`),
    });
    deletes.set(table, db.prepare(`DELETE FROM ${quote(table)} WHERE ${quote(key)} = ?`));
  }
  db.transaction(() => {
    for (const [table, kind, value] of payload.operations) {
      const key = kind === 'u' ? value[inserts.get(table).keyIndex] : value;
      deletes.get(table).run(decodeValue(key));
    }
    for (const [table, kind, value] of payload.operations) {
      if (kind === 'u') inserts.get(table).statement.run(value.map(decodeValue));
    }
  })();
}
