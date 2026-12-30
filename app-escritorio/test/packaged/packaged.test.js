import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR, errorLog, launchApp, tempDataDir } from '../e2e/helpers.js';

// Programa que deja `npm run dist` (Windows) o `npm run dist:dir` (Linux). VETCASTRO_APP_EXE indica otro.
const DEFAULT_EXE = {
  win32: path.join(APP_DIR, 'dist', 'win-unpacked', 'Veterinaria Castro.exe'),
  linux: path.join(APP_DIR, 'dist', 'linux-unpacked', 'veterinaria-castro'),
};

function packagedExe() {
  const exe = process.env.VETCASTRO_APP_EXE?.trim() || DEFAULT_EXE[process.platform];
  if (!exe) throw new Error(`No hay ejecutable por defecto en ${process.platform}. Indicar su ruta en VETCASTRO_APP_EXE.`);
  if (!fs.existsSync(exe)) {
    throw new Error(
      `No está el programa empaquetado (${exe}). Construirlo con npm run dist o npm run dist:dir, o indicar su ruta en VETCASTRO_APP_EXE.`,
    );
  }
  return exe;
}

async function waitForFile(file) {
  for (let i = 0; i < 100 && !fs.existsSync(file); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  return fs.existsSync(file);
}

test('el programa empaquetado abre, guarda, conserva los datos al volver a abrir y hace la copia diaria', async (t) => {
  const executablePath = packagedExe();
  assert.equal(
    fs.existsSync(path.join(path.dirname(executablePath), 'resources', 'default_app.asar')),
    false,
    'sin la app de ejemplo de Electron',
  );
  const dataDir = tempDataDir(t);
  const copy = path.join(path.dirname(dataDir), 'copias-datos', 'copia-diaria.db');

  let { app, page } = await launchApp(dataDir, { executablePath });
  let theme;
  try {
    assert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
    assert.match(await app.evaluate(({ app }) => app.getAppPath()), /app\.asar$/);
    // En app.asar solo entra el programa: ni pruebas ni documentos.
    const inAsar = await app.evaluate(({ app }) => process.getBuiltinModule('node:fs').readdirSync(app.getAppPath()).sort());
    assert.deepEqual(inAsar, ['node_modules', 'package.json', 'src']);
    // El binario de SQLite se carga desde app.asar.unpacked: desde dentro de app.asar no se puede.
    const sqlite = await app.evaluate(() => process.report.getReport().sharedObjects.filter((file) => /better-sqlite3/.test(file)));
    assert.equal(sqlite.length, 1, `binario de SQLite cargado: ${sqlite.join(', ')}`);
    assert.match(sqlite[0], /app\.asar\.unpacked[\\/]node_modules[\\/]better-sqlite3[\\/]prebuilds[\\/]/);
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => [...document.fonts].some((f) => f.family === 'Inter' && f.status === 'loaded')));
    assert.ok(await page.locator('.brand-logo').evaluate((img) => img.complete && img.naturalWidth > 0), 'logo visible');
    // Las capturas del manual van dentro del paquete.
    await page.evaluate(() => (location.hash = '#/ayuda/vender'));
    await page.waitForFunction(() => {
      const img = document.querySelector('main img.help-capture');
      return img?.complete && img.naturalWidth > 0;
    });
    await page.evaluate(() => (location.hash = '#/inicio'));
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Inicio');

    const toggle = page.getByRole('button', { name: 'Modo oscuro' });
    theme = (await toggle.getAttribute('aria-pressed')) === 'true' ? 'light' : 'dark';
    await toggle.click();
    await page.waitForFunction((expected) => document.documentElement.dataset.theme === expected, theme);
    // La comprobación de la copia corre en otro hilo, que también tiene que cargar desde el paquete.
    assert.ok(await waitForFile(copy), 'copia diaria creada');
    // El respaldo externo corre en un proceso aparte que también carga desde el paquete: al abrir, crea su cola.
    assert.ok(await waitForFile(path.join(path.dirname(dataDir), 'respaldo-externo-datos', 'cola')), 'proceso del respaldo abierto');
  } finally {
    await app.close();
  }

  ({ app, page } = await launchApp(dataDir, { executablePath }));
  try {
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
    assert.equal((await page.evaluate(() => window.api.call('settings.get'))).value.theme, theme);
  } finally {
    await app.close();
  }
  assert.deepEqual(fs.readdirSync(path.dirname(copy)), ['copia-diaria.db']);
  assert.deepEqual(errorLog(dataDir), []);
});
