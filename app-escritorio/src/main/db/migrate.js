import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

const FILE_PATTERN = /^(\d{3})_[a-z0-9_]+\.sql$/;

export function readMigrations(dir = MIGRATIONS_DIR) {
  const migrations = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.toLowerCase().endsWith('.sql')) continue;
    const match = FILE_PATTERN.exec(name);
    // Un .sql mal nombrado se saltaría sin aviso y nunca se aplicaría.
    if (!match) throw new Error(`Nombre de migración no válido: ${name}. Usar NNN_nombre.sql, en minúsculas`);
    const sql = fs.readFileSync(path.join(dir, name), 'utf8');
    migrations.push({ version: Number(match[1]), name, sql, checksum: checksum(sql) });
  }
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migración fuera de orden: ${m.name} debería ser la número ${i + 1}`);
  });
  return migrations;
}

function checksum(sql) {
  return crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

// Cuántas migraciones tiene la base y cuáles faltan, sin crear ni cambiar nada.
export function migrationStatus(db, migrations = readMigrations()) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  const applied = new Set(hasTable ? db.prepare('SELECT version FROM schema_migrations').pluck().all() : []);
  return { applied: applied.size, pending: migrations.filter((m) => !applied.has(m.version)).map((m) => m.name) };
}

// Aplica las migraciones pendientes en una sola transacción: si una falla, la base queda como estaba antes de la
// actualización y la versión anterior del programa la sigue abriendo (plan, Fase 12). Una migración ya aplicada no se
// edita (RD-38): si su contenido cambió, no se arranca, para no dejar la base distinta de lo que dice el repositorio.
export function migrate(db, migrations = readMigrations()) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);
  const applied = new Map(
    db
      .prepare('SELECT version, name, checksum FROM schema_migrations')
      .all()
      .map((row) => [row.version, row]),
  );
  const latest = migrations.length;
  for (const version of applied.keys()) {
    if (version > latest) throw new Error(`La base tiene la migración ${version}, más nueva que este programa (${latest})`);
  }
  const insert = db.prepare('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)');
  const pending = [];
  for (const migration of migrations) {
    const previous = applied.get(migration.version);
    if (!previous) pending.push(migration);
    else if (previous.checksum !== migration.checksum) throw new Error(`La migración ${migration.name} cambió después de aplicarse`);
  }
  db.transaction(() => {
    for (const migration of pending) {
      db.exec(migration.sql);
      insert.run(migration.version, migration.name, migration.checksum, new Date().toISOString());
    }
  })();
  return pending.map((m) => m.name);
}
