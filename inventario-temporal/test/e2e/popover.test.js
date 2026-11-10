import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let productId;

// 30 productos para que la paginación quede al pie, debajo de una tabla que llena la pantalla.
before(async () => {
  db = await createTestDatabase();
  const data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  for (let i = 0; i < 30; i += 1) {
    const created = await cashier.post('/api/products', {
      id: newId(),
      branchId: data.b1,
      name: `Producto ${String(i).padStart(2, '0')}`,
      code: `P-${i}`,
      categoryId: data.categoryId,
      unit: 'unidad',
      tracksExpiry: false,
      salePrice: '10.00',
    });
    productId ??= created.data.id;
  }
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

// Cuenta las escuchas de mousedown y resize en document y window para ver que el desplegable las quita.
function countListeners() {
  window.__listeners = { mousedown: 0, resize: 0 };
  for (const target of [Document.prototype, Window.prototype]) {
    const add = target.addEventListener;
    const remove = target.removeEventListener;
    target.addEventListener = function (type, ...rest) {
      if (type in window.__listeners) window.__listeners[type] += 1;
      return add.call(this, type, ...rest);
    };
    target.removeEventListener = function (type, ...rest) {
      if (type in window.__listeners) window.__listeners[type] -= 1;
      return remove.call(this, type, ...rest);
    };
  }
}

async function signIn(width, height = 844) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.addInitScript(countListeners);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main h1').first().waitFor();
  return { context, page, errors };
}

const openPopupBox = (page) =>
  page.locator('.select-popup:not([hidden])').evaluate((popup) => {
    const r = popup.getBoundingClientRect();
    const root = document.documentElement;
    return {
      inside: r.left >= 16 - 0.5 && r.right <= root.clientWidth - 16 + 0.5 && r.top >= 0 && r.bottom <= root.clientHeight + 0.5,
      scrollsX: root.scrollWidth > root.clientWidth,
      options: popup.querySelectorAll('[role="option"]').length,
    };
  });

test('a 320 px el select queda dentro de la pantalla y se cierra con un clic afuera', async () => {
  const { context, page, errors } = await signIn(320);
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  const trigger = page.locator('.toolbar .select-trigger').first();
  await trigger.click();
  const box = await openPopupBox(page);
  assert.equal(box.inside, true);
  assert.equal(box.scrollsX, false);
  assert.ok(box.options > 0);
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).click();
  await page.locator('.select-popup:not([hidden])').waitFor({ state: 'detached' });
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(errors, []);
  await context.close();
});

test('el select Por página al pie se abre hacia arriba, completo, sin correr la página a 1440x800', async () => {
  const { context, page, errors } = await signIn(1440, 800);
  await page.goto(`${server.baseUrl}/#/inventario`);
  const trigger = page.getByRole('combobox', { name: 'Registros por página' });
  await trigger.scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => scrollY);
  await trigger.click();
  const popup = page.locator('.select-popup:not([hidden])');
  assert.equal(await popup.getAttribute('data-side'), 'top');
  assert.deepEqual(await openPopupBox(page), { inside: true, scrollsX: false, options: 3 });
  const scroll = await page.evaluate(() => ({ y: scrollY, max: document.documentElement.scrollHeight - innerHeight }));
  assert.equal(scroll.y, scrollBefore);
  assert.ok(scroll.y <= scroll.max);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByText('1 a 30 de 30').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('a 1440x420 el select Motivo del formulario de entrada se abre completo dentro de la pantalla', async () => {
  const { context, page, errors } = await signIn(1440, 420);
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  await entry.waitFor();
  const trigger = entry.locator('.field').filter({ hasText: 'Motivo' }).locator('.select-trigger');
  await trigger.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await trigger.click();
  const box = await openPopupBox(page);
  assert.equal(box.inside, true);
  assert.ok(box.options >= 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test('si la pantalla cambia con un select abierto, las escuchas del desplegable se quitan', async () => {
  const { context, page, errors } = await signIn(1440);
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  const count = () => page.evaluate(() => ({ ...window.__listeners }));
  const base = await count();
  await page.locator('.toolbar .select-trigger').first().click();
  await page.locator('.select-popup:not([hidden])').waitFor();
  assert.deepEqual(await count(), { mousedown: base.mousedown + 1, resize: base.resize + 1 });
  await page.evaluate(() => {
    location.hash = '#/inventario';
  });
  await page.getByRole('heading', { name: 'Inventario', level: 1 }).waitFor();
  await page.mouse.click(700, 300);
  await page.setViewportSize({ width: 1400, height: 844 });
  assert.deepEqual(await count(), base);
  assert.deepEqual(errors, []);
  await context.close();
});
