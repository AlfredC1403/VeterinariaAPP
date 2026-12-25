import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { errorLog, launchApp, prepareDataDir, tempDataDir, waitForHash, waitForLog } from './helpers.js';
import { SLOW_READ_FAILED_SCREEN, SLOW_READ_SCREEN } from '../../src/main/app-protocol.js';
import { STALL_SCREEN } from '../../src/main/event-loop-watch.js';

test('un error inesperado muestra un mensaje simple, va al log y la app sigue', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => setTimeout(() => window.noExiste.algo(), 0));
    const toast = page.locator('.toast-error');
    await toast.waitFor();
    assert.match(await toast.textContent(), /Algo falló en esta pantalla\. Se puede seguir trabajando/);
    assert.doesNotMatch(await toast.textContent(), /undefined|TypeError|noExiste/);

    await page.evaluate(() => {
      Promise.reject(new Error('promesa rechazada'));
    });
    let rows = await waitForLog(dataDir, 2);
    assert.equal(rows[0].source, 'renderer');
    assert.equal(rows[0].screen, '#/inicio');
    assert.match(rows[0].message, /noExiste|undefined/);
    assert.ok(rows[0].detail);
    assert.equal(rows[1].message, 'promesa rechazada');
    // El mismo aviso no se apila.
    assert.equal(await toast.count(), 1);

    // La app sigue respondiendo.
    await page.getByRole('button', { name: 'Modo oscuro' }).click();
    await page.getByRole('button', { name: 'Ayuda' }).click();
    await waitForHash(page, '#/ayuda/inicio');
    await toast.getByRole('button', { name: 'Cerrar' }).click();
    assert.equal(await toast.count(), 0);
  } finally {
    await app.close();
  }
});

test('si la pantalla se cae, vuelve a cargar sola y queda en el log', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  const crashed = new Promise((resolve) => page.once('crash', resolve));
  try {
    await page.waitForLoadState('load');
    // Playwright falla por su cuenta si la página cae con pedidos suyos pendientes: se le da un momento.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await crashed;
    // Playwright da la página por perdida después de la caída: se lee desde el proceso principal.
    let title = null;
    for (let i = 0; i < 50 && title !== 'Inicio'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      title = await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        return wc.isCrashed() ? null : wc.executeJavaScript("document.querySelector('main h1')?.textContent ?? null");
      });
    }
    assert.equal(title, 'Inicio');
    const rows = await waitForLog(dataDir, 1);
    assert.equal(rows[0].source, 'main');
    assert.match(rows[0].message, /La pantalla se cerró/);
  } finally {
    await app.close();
  }
});

test('errorLog deja fuera las lecturas lentas y las detenciones del proceso, salvo que se pidan', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir);
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  const insert = db.prepare("INSERT INTO error_log (occurred_at, screen, source, message) VALUES ('2026-12-21T00:00:00Z', ?, 'main', ?)");
  insert.run(SLOW_READ_SCREEN, 'La lectura de index.html lleva más de 5000 ms.');
  insert.run(STALL_SCREEN, 'El proceso principal estuvo detenido 3000 ms.');
  insert.run(SLOW_READ_FAILED_SCREEN, 'sin stat');
  insert.run('Inicio', 'Algo falló');
  db.close();
  const warn = t.mock.method(console, 'warn', () => {});

  assert.deepEqual(
    errorLog(dataDir).map((row) => row.message),
    ['sin stat', 'Algo falló'],
  );
  errorLog(dataDir);
  assert.equal(warn.mock.callCount(), 2, 'cada diagnóstico se imprime una sola vez');
  assert.equal(errorLog(dataDir, { withDiagnostics: true }).length, 4);
});
