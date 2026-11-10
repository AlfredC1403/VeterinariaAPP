import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let productId;

const ROLES = [
  { username: 'caja', password: 'caja12345', admin: [] },
  { username: 'dueno', password: 'dueno12345', admin: ['auditoria'] },
  { username: 'super', password: 'super12345', admin: ['usuarios', 'sucursales', 'ajustes', 'auditoria'] },
];

before(async () => {
  db = await createTestDatabase();
  const data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const created = await cashier.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Amoxicilina 500 mg con un nombre largo para probar el ancho',
    code: 'MED-001',
    categoryId: data.categoryId,
    unit: 'tableta',
    tracksExpiry: true,
    salePrice: '12.50',
  });
  productId = created.data.id;
  await cashier.post('/api/operations/entry', {
    id: newId(),
    branchId: data.b1,
    productId,
    quantity: '20',
    reason: 'Compra',
    lotCode: 'AMX-1',
    expiresOn: '2027-06-15',
  });
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function screenFits(page, hash) {
  await page.goto(`${server.baseUrl}/${hash}`);
  await page.locator('#main h1').first().waitFor();
  await page.locator('#main .spinner').waitFor({ state: 'detached' });
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

for (const width of [1280, 390]) {
  for (const role of ROLES) {
    test(`${role.username} a ${width} px: las pantallas no se desbordan ni dan errores`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.baseUrl);
      await page.getByLabel('Usuario').fill(role.username);
      await page.getByLabel('Contraseña').fill(role.password);
      await page.getByRole('button', { name: 'Entrar' }).click();
      await page.locator('#main h1').first().waitFor();

      const screens = [
        '#/inicio',
        '#/inventario',
        `#/producto/${productId}`,
        '#/movimientos',
        '#/ayuda',
        ...role.admin.map((t) => `#/admin/${t}`),
      ];
      for (const hash of screens) assert.equal(await screenFits(page, hash), true, `${hash} se desborda`);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

test('a 1280 px el menú lateral está siempre visible y no hay botón Menú', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 844 } });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  await nav.getByRole('link', { name: 'Inventario' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Menú', exact: true }).isVisible(), false);
  await nav.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Movimientos' }).getAttribute('aria-current'), 'page');
  await context.close();
});

test('a 390 px el menú es un cajón que abre y cierra con el teclado y atrapa el foco', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const menu = page.getByRole('button', { name: 'Menú', exact: true });
  await menu.waitFor();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.isVisible(), false);
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');

  await menu.focus();
  await page.keyboard.press('Enter');
  await nav.waitFor();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  const focusedIn = () => page.evaluate(() => document.getElementById('sidebar').contains(document.activeElement));
  assert.equal(await focusedIn(), true);
  // El foco da la vuelta dentro del menú en las dos direcciones.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await focusedIn(), true);
  }
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focusedIn(), true);
  }
  await page.keyboard.press('Escape');
  await nav.waitFor({ state: 'hidden' });
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-controls')), 'sidebar');

  // Elegir una pantalla con el teclado la abre y cierra el menú.
  await page.keyboard.press('Space');
  await nav.waitFor();
  await nav.getByRole('link', { name: 'Inventario' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Inventario', level: 1 }).waitFor();
  await nav.waitFor({ state: 'hidden' });

  // El botón X y el clic afuera también lo cierran.
  await menu.click();
  await page.getByRole('button', { name: 'Cerrar menú' }).click();
  await nav.waitFor({ state: 'hidden' });
  await menu.click();
  await nav.waitFor();
  await page.mouse.click(380, 600);
  await nav.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  await context.close();
});
