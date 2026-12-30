import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { errorLog, launchApp, tempDataDir, waitForLog, waitForScreen } from './helpers.js';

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
    assert.equal(settings.value.theme, theme);
  } finally {
    await app.close();
  }
});

test('no intenta ninguna conexión fuera de la app y las fuentes y el logo se ven sin internet', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
    for (const name of ['Inter', 'Plus Jakarta Sans']) assert.ok(loaded.includes(name), `${name} cargada`);
    const logo = page.locator('.brand-logo');
    assert.ok(await logo.evaluate((img) => img.complete && img.naturalWidth > 0), 'logo visible');
    assert.match(await page.locator('main h1').evaluate((el) => getComputedStyle(el).fontFamily), /^"Plus Jakarta Sans"/);
    assert.match(await page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily), /^Inter/);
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
    assert.deepEqual(errorLog(dataDir), []);
    // Lo que pase la política de contenido lo corta el proceso principal y queda en el log.
    await app.evaluate(({ session }) => session.defaultSession.fetch('https://example.com/directo').catch(() => null));
    const rows = await waitForLog(dataDir, 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].message, 'Petición bloqueada: https://example.com/directo');
  } finally {
    await app.close();
  }
});

test('la pantalla no tiene acceso a Node ni puede pedir funciones que no existen', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    assert.equal(await page.evaluate(() => typeof require), 'undefined');
    assert.equal(await page.evaluate(() => typeof process), 'undefined');
    assert.equal((await page.evaluate(() => window.api.call('fs.readFile', '/etc/passwd'))).ok, false);
    assert.equal((await page.evaluate(() => window.api.call('settings.setTheme', { theme: 'rosado' }))).ok, false);
  } finally {
    await app.close();
  }
});

test('el botón Ayuda y F1 abren la página de la pantalla, Volver regresa y el índice busca', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    await page.getByRole('button', { name: 'Ayuda' }).click();
    await waitForScreen(page, '#/ayuda/inicio', 'Ayuda: Inicio');
    assert.equal(await page.locator('img.help-capture').getAttribute('src'), 'img/manual/inicio.png');
    // El foco pasa al contenido nuevo.
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
    await page.getByRole('button', { name: 'Volver' }).click();
    await waitForScreen(page, '#/inicio', 'Inicio');

    await page.keyboard.press('F1');
    await waitForScreen(page, '#/ayuda/inicio', 'Ayuda: Inicio');
    // Volver también responde a Espacio.
    await page.getByRole('button', { name: 'Volver' }).focus();
    await page.keyboard.press('Space');
    await waitForScreen(page, '#/inicio', 'Inicio');

    await page.getByRole('navigation', { name: 'Ayuda' }).getByRole('link', { name: 'Ayuda' }).click();
    await waitForScreen(page, '#/ayuda', 'Ayuda');
    const search = page.getByLabel('Buscar en la ayuda');
    assert.equal(await search.getAttribute('type'), 'text');
    const results = page.locator('#help-results li');
    assert.ok((await results.count()) >= 2);
    await search.fill('MODO OSCURO');
    assert.deepEqual(await results.allTextContents(), ['Inicio']);
    // Una palabra que ninguna página puede tener: frases comunes ya aparecen en los mensajes de la ayuda.
    await search.fill('qwerty');
    assert.equal(await results.count(), 0);
    assert.match(await page.getByRole('status').first().textContent(), /Ninguna página ni guía menciona esa búsqueda/);
    await search.fill('');
    await page.getByRole('link', { name: 'Cómo abrir la ayuda' }).click();
    await waitForScreen(page, '#/ayuda/ayuda', 'Ayuda: Cómo abrir la ayuda');
    // Desde la ayuda, F1 sigue en la ayuda, y Volver regresa al índice de donde se vino.
    await page.keyboard.press('F1');
    await waitForScreen(page, '#/ayuda/ayuda', 'Ayuda: Cómo abrir la ayuda');
    await page.getByRole('button', { name: 'Volver' }).click();
    await waitForScreen(page, '#/ayuda', 'Ayuda');
    // Una página que no existe vuelve al índice, y una ruta desconocida a Inicio.
    await page.evaluate(() => (location.hash = '#/ayuda/no-existe'));
    await waitForScreen(page, '#/ayuda', 'Ayuda');
    await page.evaluate(() => (location.hash = '#/xyz'));
    await waitForScreen(page, '#/inicio', 'Inicio');
  } finally {
    await app.close();
  }
});

test('F1 justo después de cambiar de pantalla abre la ayuda de la pantalla nueva', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    for (let i = 0; i < 10; i += 1) {
      await page.evaluate(() => (location.hash = '#/ayuda'));
      await page.evaluate(() => {
        location.hash = '#/inicio';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true }));
      });
      await waitForScreen(page, '#/ayuda/inicio', 'Ayuda: Inicio');
    }
  } finally {
    await app.close();
  }
});

test('el botón Modo oscuro se ve marcado mientras el modo oscuro está activo', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    const toggle = page.getByRole('button', { name: 'Modo oscuro' });
    if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
    const off = await toggle.evaluate((el) => getComputedStyle(el).backgroundColor);
    await toggle.click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    const surface = await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')).backgroundColor);
    const on = await toggle.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.notEqual(on, off);
    assert.notEqual(on, surface);
  } finally {
    await app.close();
  }
});
