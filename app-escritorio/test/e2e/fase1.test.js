import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELP_PAGES } from '../../src/renderer/js/help/pages.js';
import { errorLog, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const SCREENS = [
  { hash: '#/inicio', title: 'Inicio' },
  { hash: '#/ayuda', title: 'Ayuda' },
  ...HELP_PAGES.map((p) => ({ hash: `#/ayuda/${p.key}`, title: `Ayuda: ${p.title}` })),
];

async function assertFontsAndLogo(page, where) {
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => [...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`));
  for (const name of ['Inter', 'Plus Jakarta Sans']) {
    assert.ok(
      fonts.some((f) => f.startsWith(name) && f.endsWith('loaded')),
      `${where}: ${name} cargada (${fonts.join(', ')})`,
    );
  }
  assert.match(await page.locator('main h1').evaluate((el) => getComputedStyle(el).fontFamily), /^"Plus Jakarta Sans"/, where);
  assert.ok(await page.locator('.brand-logo').evaluate((img) => img.complete && img.naturalWidth > 0), `${where}: logo visible`);
  // Los iconos y las imágenes de la pantalla también cargaron.
  const broken = await page.evaluate(() =>
    [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
  );
  assert.deepEqual(broken, [], where);
}

test('Fase 1: con la red cortada, todas las pantallas en modo claro y oscuro se ven y no hay ni un intento de conexión', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await app.evaluate(({ session }) => session.defaultSession.enableNetworkEmulation({ offline: true }));
    const requests = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.reload();
    await page.waitForSelector('main h1');

    const toggle = page.getByRole('button', { name: 'Modo oscuro' });
    for (const theme of ['light', 'dark']) {
      if (((await toggle.getAttribute('aria-pressed')) === 'true') !== (theme === 'dark')) await toggle.click();
      await page.waitForFunction((expected) => document.documentElement.dataset.theme === expected, theme);
      for (const screen of SCREENS) {
        await page.evaluate((hash) => (location.hash = hash), screen.hash);
        await waitForScreen(page, screen.hash, screen.title);
        await assertFontsAndLogo(page, `${screen.hash} en modo ${theme}`);
      }
    }

    assert.ok(requests.length > 0, 'la prueba vio las peticiones de la pantalla');
    const outside = requests.filter((url) => !url.startsWith('app://local/') && !url.startsWith('data:'));
    assert.deepEqual(outside, []);
    // El proceso principal anota cada petición que corta: ninguna.
    assert.deepEqual(errorLog(dataDir), []);
  } finally {
    await app.close();
  }
});
