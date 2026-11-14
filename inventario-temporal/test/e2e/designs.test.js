import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createTestDatabase, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;

before(async () => {
  db = await createTestDatabase();
  await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function login(page, username, password) {
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('navigation', { name: 'Secciones' }).waitFor();
}

test('el administrador abre Diseños, cambia de diseño y navega dentro del boceto', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');

  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Diseños' }).click();
  await page.getByRole('heading', { name: 'Diseños', level: 1 }).waitFor();
  const tabs = page.getByRole('navigation', { name: 'Diseños' });
  assert.deepEqual(await tabs.getByRole('link').allTextContents(), ['Actual', 'Terracota', 'Verde']);
  assert.equal(await tabs.getByRole('link', { name: 'Actual' }).getAttribute('aria-current'), 'page');

  // El boceto corre dentro del marco: Nueva venta, arriba en el boceto, lleva a Vender.
  const sketch = page.frameLocator('iframe[title="Boceto del diseño Actual"]');
  await sketch.getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
  await sketch.getByRole('link', { name: 'Nueva venta' }).click();
  await sketch.getByRole('heading', { name: 'Vender', level: 1 }).waitFor();

  await tabs.getByRole('link', { name: 'Verde' }).click();
  await page.waitForURL(/#\/disenos\/green$/);
  const green = page.locator('iframe[title="Boceto del diseño Verde"]');
  assert.equal(await green.getAttribute('sandbox'), 'allow-scripts');
  await page.frameLocator('iframe[title="Boceto del diseño Verde"]').getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Abrir en otra pestaña' }).getAttribute('href'), '/api/designs/green');

  // Volver a la dirección deja abierto el mismo diseño.
  await page.reload();
  await page.getByRole('navigation', { name: 'Diseños' }).waitFor();
  assert.equal(
    await page.getByRole('navigation', { name: 'Diseños' }).getByRole('link', { name: 'Verde' }).getAttribute('aria-current'),
    'page',
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test('el cajero no tiene Diseños en el menú y la dirección no le muestra la pantalla', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await login(page, 'caja', 'caja12345');
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.getByRole('link', { name: 'Diseños' }).count(), 0);
  await page.goto(`${server.baseUrl}/#/disenos`);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Diseños', level: 1 }).count(), 0);
  assert.equal(await page.locator('iframe').count(), 0);
  await context.close();
});
