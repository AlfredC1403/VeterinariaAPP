import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

// WAL con synchronous=FULL: una operación confirmada sobrevive a un corte de luz (plan, sección 2).
export function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
