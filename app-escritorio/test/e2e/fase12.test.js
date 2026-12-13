import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import electronPath from 'electron';
import Database from 'better-sqlite3';
import { migrate, readMigrations } from '../../src/main/db/migrate.js';
import { PRE_UPDATE_FILE } from '../../src/main/backup.js';
import { UPDATE_EXIT, UPDATE_FLAG } from '../../src/main/update.js';
import {
  APP_DIR,
  apiCalls,
  electronEnv,
  fakeApiResponses,
  heading,
  launchApp,
  PASSWORDS,
  prepareDataDir,
  readDb,
  signIn,
  signOut,
  tempDataDir,
  waitForScreen,
} from './helpers.js';

const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version;
const testMode = (dataDir) => readDb(dataDir, 'SELECT test_mode FROM branch_settings')[0].test_mode;

// Corre el programa como lo hace el instalador y devuelve el código con que terminó.
function runUpdateMode(dataDir) {
  return new Promise((resolve, reject) => {
    // En Linux Chromium no arranca sin un sandbox configurado; Playwright agrega --no-sandbox solo, aquí va a mano.
    const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
    const child = spawn(electronPath, [...sandbox, APP_DIR, UPDATE_FLAG], { env: electronEnv(dataDir), stdio: 'ignore' });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('El modo actualizar no terminó en 60 segundos'));
    }, 60_000);
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

const copiesDir = (dataDir) => path.join(path.dirname(dataDir), `copias-${path.basename(dataDir)}`);

test('preparar sin modo pruebas con el teclado y ver la versión en el inicio de sesión', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { prepare: false });
  try {
    await heading(page, 'Preparar esta computadora');
    const box = page.getByRole('checkbox', { name: 'Empezar en modo pruebas' });
    assert.equal(await box.getAttribute('aria-checked'), 'true');
    await page.getByLabel('Nombre de la sucursal').fill('Principal');
    await page.getByLabel('Usuario del superadmin').fill('moises');
    await page.getByLabel('Clave del superadmin', { exact: true }).fill(PASSWORDS.moises);
    await page.getByLabel('Repetir la clave del superadmin').fill(PASSWORDS.moises);
    await page.getByLabel('Clave inicial del administrador').fill('clave-inicial-a');
    await page.getByLabel('Clave inicial del cajero').fill('clave-inicial-c');
    await page.keyboard.press('Tab');
    assert.equal(await box.evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press('Space');
    assert.equal(await box.getAttribute('aria-checked'), 'false');
    // Enter sobre la casilla no la cambia ni envía el formulario.
    await page.keyboard.press('Enter');
    assert.equal(await box.getAttribute('aria-checked'), 'false');
    await page.getByRole('button', { name: 'Preparar' }).click();
    await heading(page, 'Iniciar sesión');
    assert.equal(testMode(dataDir), 0);
    await page.locator('.login-version', { hasText: `Versión ${VERSION}` }).waitFor();
  } finally {
    await app.close();
  }
});

test('el superadmin ve y cambia el modo pruebas; el administrador no lo ve', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'moises' });
  try {
    assert.equal(testMode(dataDir), 1);
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    const control = page.getByRole('switch', { name: /Modo pruebas/ });
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-checked'), 'true');
    await control.focus();
    await page.keyboard.press('Space');
    await page.locator('.toast', { hasText: 'Modo pruebas desactivado.' }).waitFor();
    assert.equal(testMode(dataDir), 0);
    await control.click();
    await page.locator('.toast', { hasText: 'Modo pruebas activado.' }).waitFor();
    assert.equal(testMode(dataDir), 1);

    await signOut(page, 'Superadmin');
    await signIn(page, 'administrador');
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    await page.locator('dl.facts').first().waitFor();
    assert.equal(await page.getByRole('switch', { name: /Modo pruebas/ }).count(), 0);
    assert.equal(await page.getByText('Puesta en marcha').count(), 0);
  } finally {
    await app.close();
  }
});

test('si no carga el modo pruebas, el panel avisa solo y la configuración se sigue viendo; mientras guarda no cambia', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'moises' });
  try {
    await fakeApiResponses(app, { 'settings.testMode': { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' } });
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Puesta en marcha' }) });
    await panel.getByText('No se pudo cargar el modo pruebas. Intentar de nuevo.').waitFor();
    await page.locator('dl.facts dd', { hasText: 'Principal' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Cambiar la configuración' }).getAttribute('aria-disabled'), null);

    await fakeApiResponses(app, {});
    await panel.getByRole('button', { name: 'Intentar de nuevo' }).click();
    const control = page.getByRole('switch', { name: /Modo pruebas/ });
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-checked'), 'true');

    await fakeApiResponses(app, { 'settings.setTestMode': { hold: true } });
    await control.click();
    assert.equal(await control.getAttribute('aria-disabled'), 'true');
    await control.click({ force: true });
    assert.equal(await control.getAttribute('aria-checked'), 'false');
    await fakeApiResponses(app, {});
    await page.locator('.toast', { hasText: 'Modo pruebas desactivado.' }).waitFor();
    assert.equal(await control.getAttribute('aria-disabled'), null);
    assert.equal(await apiCalls(app, 'settings.setTestMode'), 1);
    assert.equal(testMode(dataDir), 0);
  } finally {
    await app.close();
  }
});

test('modo actualizar: copia la base, aplica las migraciones nuevas y termina sin abrir ventana', async (t) => {
  const dataDir = tempDataDir(t);
  const all = readMigrations();
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  migrate(db, all.slice(0, all.length - 1));
  db.close();
  assert.equal(await runUpdateMode(dataDir), UPDATE_EXIT.ok);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM schema_migrations')[0].n, all.length);
  // Se cierra antes de que la prueba borre la carpeta: Windows no borra un archivo abierto.
  const copy = new Database(path.join(copiesDir(dataDir), PRE_UPDATE_FILE), { readonly: true });
  let copied;
  try {
    copied = copy.prepare('SELECT count(*) FROM schema_migrations').pluck().get();
  } finally {
    copy.close();
  }
  assert.equal(copied, all.length - 1);
});

test('modo actualizar con el programa abierto en la misma carpeta de datos no toca la base', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir);
  const { app } = await launchApp(dataDir);
  try {
    assert.equal(await runUpdateMode(dataDir), UPDATE_EXIT.running);
    assert.equal(fs.existsSync(path.join(copiesDir(dataDir), PRE_UPDATE_FILE)), false);
  } finally {
    await app.close();
  }
});
