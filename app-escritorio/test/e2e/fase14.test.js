import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goTo, launchTemp, signOut, waitForScreen } from './helpers.js';
import { HELP_GUIDES, HELP_PAGES } from '../../src/renderer/js/help/pages.js';

// Fase 14: el manual muestra la captura de cada pantalla, desde dentro de la app y sin internet.

// La captura de la página abierta ya cargó y tiene su descripción como texto alternativo.
async function captureShown(page, scope, alt) {
  await page.waitForFunction(
    ([selector, expected]) => {
      const img = document.querySelector(`${selector} img.help-capture`);
      return img?.complete && img.naturalWidth > 0 && img.alt === expected;
    },
    [scope, alt],
    { timeout: 5000 },
  );
}

const offline = (app) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.session.enableNetworkEmulation({ offline: true }));

test('recorrido del índice de la ayuda sin red: cada página y cada guía abre con su captura', async (t) => {
  const { app, page } = await launchTemp(t);
  await offline(app);
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const index = [
    ['#help-results', HELP_PAGES, 'Ayuda'],
    ['#help-guides', HELP_GUIDES, 'Guía'],
  ];
  for (const [list, pages, kind] of index) {
    const titles = await page.locator(`${list} a`).allTextContents();
    assert.deepEqual(
      titles,
      pages.map((p) => p.title),
    );
    for (const [i, entry] of pages.entries()) {
      await page.locator(`${list} a`).nth(i).click();
      await waitForScreen(page, `#/ayuda/${entry.key}`, `${kind}: ${entry.title}`);
      await captureShown(page, 'main', entry.capture);
      await page.getByRole('button', { name: 'Volver' }).click();
      await waitForScreen(page, '#/ayuda', 'Ayuda');
    }
  }
});

test('el panel de ayuda con una ventana abierta y la ayuda para entrar también muestran su captura', async (t) => {
  const { app, page } = await launchTemp(t, { user: 'cajero' });
  await offline(app);
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  await page.getByRole('dialog', { name: 'Registrar salida para gastos' }).waitFor();
  await page.keyboard.press('F1');
  await page.locator('.help-panel').waitFor();
  await captureShown(page, '.help-panel', HELP_PAGES.find((p) => p.key === 'caja').capture);
  // En el panel la captura va después de los pasos; en la página, antes.
  const panelOrder = await page.locator('.help-panel article > *').evaluateAll((nodes) => nodes.map((n) => n.tagName));
  assert.equal(panelOrder.at(-1), 'IMG');
  await page.keyboard.press('Escape');
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');

  await signOut(page, 'Cajero');
  await page.getByRole('link', { name: 'Ayuda para entrar' }).click();
  await waitForScreen(page, '#/ayuda/iniciar-sesion', 'Ayuda: Iniciar sesión');
  await captureShown(page, 'main', HELP_PAGES.find((p) => p.key === 'iniciar-sesion').capture);
  const pageOrder = await page.locator('main article > *').evaluateAll((nodes) => nodes.map((n) => n.tagName));
  assert.deepEqual(pageOrder.slice(0, 2), ['P', 'IMG']);
});
