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

// Errores de la página y de la consola, incluidos los del boceto dentro del marco.
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${message.location().url}: ${message.text()}`);
  });
  return errors;
}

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
  // Desde que entra: antes, /api/auth/me responde 401 a propósito.
  await login(page, 'dueno', 'dueno12345');
  const errors = watchErrors(page);

  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Diseños' }).click();
  await page.getByRole('heading', { name: 'Diseños', level: 1 }).waitFor();
  const tabs = page.getByRole('navigation', { name: 'Diseños propuestos' });
  assert.deepEqual(await tabs.getByRole('link').allTextContents(), ['Actual', 'Terracota', 'Verde']);
  assert.equal(await tabs.getByRole('link', { name: 'Actual' }).getAttribute('aria-current'), 'page');

  // El boceto corre dentro del marco: Nueva venta, arriba en el boceto, lleva a Vender.
  const sketch = page.frameLocator('iframe[title="Boceto del diseño Actual"]');
  await sketch.getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
  await sketch.getByRole('link', { name: 'Nueva venta' }).click();
  await sketch.getByRole('heading', { name: 'Vender', level: 1 }).waitFor();

  // A 1440 px el boceto se ve a ancho de escritorio, achicado: el menú queda fijo a la izquierda y no en el cajón.
  assert.equal(await sketch.locator('body').evaluate(() => window.innerWidth), 1440);
  assert.ok(await sketch.getByRole('button', { name: 'Contraer el menú' }).isVisible());
  assert.ok(!(await sketch.getByRole('button', { name: 'Menú', exact: true }).isVisible()));

  // Con el teclado: Enter en la pestaña cambia de diseño y el foco queda en la pestaña elegida.
  await tabs.getByRole('link', { name: 'Verde' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/#\/disenos\/green$/);
  await page.locator('iframe[title="Boceto del diseño Verde"]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Verde');
  const green = page.locator('iframe[title="Boceto del diseño Verde"]');
  assert.equal(await green.getAttribute('sandbox'), 'allow-scripts');
  await page.frameLocator('iframe[title="Boceto del diseño Verde"]').getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Abrir en otra pestaña' }).getAttribute('href'), '/api/designs/green');

  // Volver a la dirección deja abierto el mismo diseño.
  await page.reload();
  await tabs.waitFor();
  assert.equal(await tabs.getByRole('link', { name: 'Verde' }).getAttribute('aria-current'), 'page');
  // Los bocetos corren sin errores en la consola, tampoco dentro del marco.
  await page.frameLocator('iframe[title="Boceto del diseño Verde"]').getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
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

test('una dirección con un diseño que no existe muestra el primero y corrige la dirección', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await login(page, 'dueno', 'dueno12345');
  await page.goto(`${server.baseUrl}/#/disenos/inexistente`);
  const tabs = page.getByRole('navigation', { name: 'Diseños propuestos' });
  await tabs.waitFor();
  assert.equal(await tabs.getByRole('link', { name: 'Actual' }).getAttribute('aria-current'), 'page');
  assert.match(page.url(), /#\/disenos\/current$/);
  await context.close();
});

test('si el diseño no se puede cargar se ve qué pasó y se puede volver a intentar', async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await login(page, 'dueno', 'dueno12345');
  let fail = true;
  await page.route('**/api/designs/current', (route) =>
    fail
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'No se pudo completar la acción.' }) })
      : route.continue(),
  );
  await page.goto(`${server.baseUrl}/#/disenos/current`);
  const alert = page.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.textContent(), /No se pudo completar la acción\./);
  assert.equal(await page.locator('iframe').count(), 0, 'sin marco en blanco');
  fail = false;
  await alert.getByRole('button', { name: 'Volver a intentar' }).click();
  await page.frameLocator('iframe[title="Boceto del diseño Actual"]').getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();

  // Sin conexión también avisa en vez de dejar el marco vacío.
  await page.route('**/api/designs/green', (route) => route.abort('internetdisconnected'));
  await page.getByRole('navigation', { name: 'Diseños propuestos' }).getByRole('link', { name: 'Verde' }).click();
  await page.getByRole('alert').filter({ hasText: 'Sin conexión' }).waitFor();
  await context.close();
});

test('el diseño abierto en otra pestaña sin sesión muestra una página que dice qué hacer', async () => {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const page = await context.newPage();
  await page.goto(`${server.baseUrl}/api/designs/terracotta`);
  assert.equal(await page.getByRole('heading', { name: 'No se pudo abrir el diseño', level: 1 }).count(), 1);
  assert.match(await page.locator('body').textContent(), /La sesión terminó/);
  await context.close();
});
