import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let productId;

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
    name: 'Vacuna antirrábica',
    code: 'VAC-001',
    categoryId: data.categoryId,
    unit: 'frasco',
    tracksExpiry: true,
    salePrice: '150.00',
  });
  productId = created.data.id;
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function signIn(width) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main h1').first().waitFor();
  return { context, page, errors };
}

async function openOperations(page) {
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
}

const focused = (page) =>
  page.evaluate(() => ({
    label: document.activeElement?.getAttribute('aria-label'),
    id: document.activeElement?.id,
    tag: document.activeElement?.tagName,
  }));

// El calendario queda a 16 px o más de cada borde y ni la página ni el fondo del modal
// se desplazan a lo ancho (si el calendario se saliera, el fondo del modal se correría para mostrarlo).
const popupFits = (page) =>
  page.locator('.datepicker-popup:not([hidden])').evaluate((popup) => {
    const r = popup.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    const scrollers = [document.documentElement, document.querySelector('.modal-backdrop')].filter(Boolean);
    return {
      inside: r.left >= 16 - 0.5 && r.right <= viewport - 16 + 0.5,
      scrolls: scrollers.some((el) => el.scrollWidth > el.clientWidth || el.scrollLeft > 0),
    };
  });

test('el icono de calendario va dentro del campo, tiene nombre y abre y cierra el calendario debajo del campo', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const from = page.locator('.toolbar .field').filter({ hasText: 'Desde' });
  const toggle = from.getByRole('button', { name: 'Abrir calendario' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.getByRole('button', { name: 'Calendario', exact: true }).count(), 0);

  const geometry = await from.locator('.datepicker').evaluate((root) => {
    const box = root.querySelector('.datepicker-control').getBoundingClientRect();
    const input = root.querySelector('input').getBoundingClientRect();
    const button = root.querySelector('button').getBoundingClientRect();
    return {
      inside: button.left >= box.left && button.right <= box.right + 0.5 && button.top >= box.top && button.bottom <= box.bottom + 0.5,
      rightOfInput: button.left >= input.right - 0.5,
      atRightEdge: Math.abs(box.right - button.right) < 1,
      width: button.width,
      height: button.height,
    };
  });
  assert.equal(geometry.inside, true, 'el icono está fuera del campo');
  assert.equal(geometry.rightOfInput, true);
  assert.equal(geometry.atRightEdge, true);
  assert.ok(geometry.width >= 44 && geometry.height >= 44, `área táctil ${geometry.width}x${geometry.height}`);

  await toggle.click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.match((await focused(page)).label, /^\d{4}-\d{2}-\d{2}$/);
  const below = await from.locator('.datepicker').evaluate((root) => {
    const box = root.querySelector('.datepicker-control').getBoundingClientRect();
    const popup = root.querySelector('.datepicker-popup').getBoundingClientRect();
    return { top: popup.top >= box.bottom, aligned: Math.abs(popup.left - box.left) < 1 };
  });
  assert.deepEqual(below, { top: true, aligned: true });

  await toggle.click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

  await toggle.click();
  await calendar.waitFor();
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('la fecha se escribe directo y un clic en el texto no abre el calendario', async () => {
  const { context, page } = await signIn(1440);
  await openOperations(page);
  const input = page.getByLabel('Desde');
  await input.click();
  assert.equal(await page.locator('.datepicker-popup:not([hidden])').count(), 0);
  await input.pressSequentially('2026-03-10');
  assert.equal(await input.inputValue(), '2026-03-10');
  assert.equal((await focused(page)).tag, 'INPUT');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('.toolbar .field-error').filter({ hasText: /\S/ }).count(), 0);

  await input.fill('2026-02-30');
  await page.keyboard.press('Tab');
  await page.getByText('La fecha 2026-02-30 no existe. Revisar el día y el mes.').waitFor();
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('.toolbar .field').filter({ hasText: 'Desde' }).locator('.datepicker-control.invalid').count(), 1);

  await input.fill('10/03/2026');
  await page.keyboard.press('Tab');
  await page.getByText('Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.').waitFor();
  await context.close();
});

test('con el teclado: Alt+Flecha abajo abre, las flechas recorren los días, Enter elige y Esc devuelve el foco al campo', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const input = page.getByLabel('Hasta');
  await input.fill('2026-03-10');
  await input.press('Alt+ArrowDown');
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  assert.equal((await focused(page)).label, '2026-03-10');
  assert.equal(await calendar.locator('[aria-selected="true"]').getAttribute('aria-label'), '2026-03-10');

  await page.keyboard.press('ArrowRight');
  assert.equal((await focused(page)).label, '2026-03-11');
  await page.keyboard.press('ArrowDown');
  assert.equal((await focused(page)).label, '2026-03-18');
  await page.keyboard.press('PageDown');
  assert.equal((await focused(page)).label, '2026-04-18');
  await calendar.getByText('abril 2026').waitFor();
  await page.keyboard.press('Enter');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2026-04-18');
  assert.equal((await focused(page)).id, await input.getAttribute('id'));

  await input.press('Alt+ArrowDown');
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal((await focused(page)).id, await input.getAttribute('id'));
  assert.equal(await input.inputValue(), '2026-04-18');

  await input.press('Alt+ArrowDown');
  await calendar.waitFor();
  await page.keyboard.press('Tab');
  await calendar.waitFor({ state: 'hidden' });

  // Tab desde el campo llega al icono y Enter lo abre.
  await input.focus();
  await page.keyboard.press('Tab');
  assert.equal((await focused(page)).label, 'Abrir calendario');
  await page.keyboard.press('Enter');
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a 320 px el calendario no se sale de la pantalla en Movimientos ni en el formulario de entrada', async () => {
  const { context, page, errors } = await signIn(320);
  await openOperations(page);
  for (const label of ['Desde', 'Hasta']) {
    const field = page.locator('.toolbar .field').filter({ hasText: label });
    await field.getByRole('button', { name: 'Abrir calendario' }).click();
    assert.deepEqual(await popupFits(page), { inside: true, scrolls: false }, label);
    await page.keyboard.press('Escape');
  }

  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  await entry.waitFor();
  await entry.getByRole('button', { name: 'Abrir calendario' }).click();
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor();
  assert.deepEqual(await popupFits(page), { inside: true, scrolls: false }, 'formulario de entrada');

  // Esc cierra solo el calendario; el formulario sigue abierto.
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor({ state: 'hidden' });
  assert.equal(await entry.isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('en el formulario de entrada el día elegido queda en Fecha de vencimiento', async () => {
  const { context, page, errors } = await signIn(1440);
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  const input = entry.getByLabel(/Fecha de vencimiento/);
  await input.fill('2027-01-31');
  await entry.getByRole('button', { name: 'Abrir calendario' }).click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.getByRole('button', { name: '2027-01-15' }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2027-01-15');
  assert.equal(await entry.isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
