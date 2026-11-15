import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { _electron as electron } from 'playwright';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// La carpeta de datos va dentro de una carpeta propia de la prueba, que también guarda la carpeta de copias de al lado.
export function tempDataDir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'datos');
  fs.mkdirSync(dir);
  return dir;
}

// Abre la app con una carpeta de datos propia de la prueba y devuelve la app y su ventana.
// Con executablePath abre el programa empaquetado en lugar del código fuente.
export async function launchApp(dataDir, { executablePath } = {}) {
  const env = { ...process.env, VETCASTRO_DATA_DIR: dataDir };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch(executablePath ? { executablePath, args: [], env } : { args: [APP_DIR], env });
  const page = await app.firstWindow();
  await page.waitForSelector('main h1');
  return { app, page };
}

export function waitForHash(page, hash) {
  return page.waitForFunction((expected) => location.hash === expected, hash, { timeout: 5000 });
}

// Espera a que la pantalla ya esté dibujada, no solo a que cambie la dirección.
export async function waitForScreen(page, hash, title) {
  await waitForHash(page, hash);
  await page.waitForFunction((expected) => document.querySelector('main h1')?.textContent === expected, title, { timeout: 5000 });
}

export function errorLog(dataDir) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db.prepare('SELECT screen, source, message, detail FROM error_log ORDER BY id').all();
  } finally {
    db.close();
  }
}

export async function waitForLog(dataDir, count) {
  for (let i = 0; i < 50; i += 1) {
    const rows = errorLog(dataDir);
    if (rows.length >= count) return rows;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return errorLog(dataDir);
}
