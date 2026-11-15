import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function tempDataDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Abre la app con una carpeta de datos propia de la prueba y devuelve la app y su ventana.
export async function launchApp(dataDir) {
  const env = { ...process.env, VETCASTRO_DATA_DIR: dataDir };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [APP_DIR], env });
  const page = await app.firstWindow();
  await page.waitForSelector('main h1');
  return { app, page };
}

export function waitForHash(page, hash) {
  return page.waitForFunction((expected) => location.hash === expected, hash, { timeout: 5000 });
}
