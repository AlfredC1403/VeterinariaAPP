import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, tempDataDir, waitForHash } from './helpers.js';

test('abre, guarda en SQLite y conserva los datos al cerrar y volver a abrir', async (t) => {
  const dataDir = tempDataDir(t);
  let { app, page } = await launchApp(dataDir);
  try {
    assert.equal(await page.title(), 'Veterinaria Castro');
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');
    const toggle = page.getByRole('button', { name: 'Modo oscuro' });
    const wasDark = (await toggle.getAttribute('aria-pressed')) === 'true';
    await toggle.click();
    const expected = wasDark ? 'light' : 'dark';
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, expected);
  } finally {
    await app.close();
  }
  assert.ok(fs.existsSync(path.join(dataDir, 'veterinaria.db')));

  ({ app, page } = await launchApp(dataDir));
  try {
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    const pressed = await page.getByRole('button', { name: 'Modo oscuro' }).getAttribute('aria-pressed');
    assert.equal(pressed, String(theme === 'dark'));
    const settings = await page.evaluate(() => window.api.call('settings.get'));
    assert.equal(settings.theme, theme);
  } finally {
    await app.close();
  }
});

test('no intenta ninguna conexión fuera de la app y las fuentes y el logo se ven sin internet', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
    assert.ok(
      loaded.some((family) => family.includes('Nunito')),
      'Nunito cargada',
    );
    const logo = page.locator('.brand-logo');
    assert.ok(await logo.evaluate((img) => img.complete && img.naturalWidth > 0), 'logo visible');
    const font = await page.locator('main h1').evaluate((el) => getComputedStyle(el).fontFamily);
    assert.match(font, /Nunito/);
    // Una imagen de internet la frena la política de contenido antes de salir de la computadora.
    const violation = await page.evaluate(
      () =>
        new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => resolve(event.blockedURI), { once: true });
          const img = new Image();
          img.src = 'https://example.com/x.png';
        }),
    );
    assert.equal(violation, 'https://example.com/x.png');
    assert.deepEqual(await app.evaluate(() => globalThis.blockedRequests), []);
  } finally {
    await app.close();
  }
});

test('la pantalla no tiene acceso a Node ni puede pedir funciones que no existen', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    assert.equal(await page.evaluate(() => typeof require), 'undefined');
    assert.equal(await page.evaluate(() => typeof process), 'undefined');
    await assert.rejects(page.evaluate(() => window.api.call('fs.readFile', '/etc/passwd')));
    await assert.rejects(page.evaluate(() => window.api.call('settings.setTheme', { theme: 'rosado' })));
  } finally {
    await app.close();
  }
});

test('el botón Ayuda y F1 abren la página de la pantalla, Volver regresa y el índice busca', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    await page.getByRole('button', { name: 'Ayuda' }).click();
    await waitForHash(page, '#/ayuda/inicio');
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');
    assert.match(await page.locator('.capture-mark').textContent(), /^\[Captura pendiente: /);
    await page.getByRole('link', { name: 'Volver' }).click();
    await waitForHash(page, '#/inicio');

    await page.keyboard.press('F1');
    await waitForHash(page, '#/ayuda/inicio');

    await page.getByRole('navigation', { name: 'Ayuda' }).getByRole('link', { name: 'Ayuda' }).click();
    await waitForHash(page, '#/ayuda');
    const results = page.locator('#help-results li');
    assert.ok((await results.count()) >= 2);
    await page.getByLabel('Buscar en la ayuda').fill('MODO OSCURO');
    assert.deepEqual(await results.allTextContents(), ['Inicio']);
    await page.getByLabel('Buscar en la ayuda').fill('palabra que no existe');
    assert.equal(await results.count(), 0);
    assert.match(await page.getByRole('status').textContent(), /Ninguna página menciona esa búsqueda/);
    await page.getByLabel('Buscar en la ayuda').fill('');
    await page.getByRole('link', { name: 'Cómo abrir la ayuda' }).click();
    await waitForHash(page, '#/ayuda/ayuda');
    // Desde la ayuda, F1 sigue en la ayuda.
    await page.keyboard.press('F1');
    await waitForHash(page, '#/ayuda/ayuda');
    // Una página que no existe vuelve al índice.
    await page.evaluate(() => (location.hash = '#/ayuda/no-existe'));
    await waitForHash(page, '#/ayuda');
  } finally {
    await app.close();
  }
});
