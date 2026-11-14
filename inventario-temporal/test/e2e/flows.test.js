import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let data;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

async function login(page, username, password) {
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page
    .getByRole('heading', { name: /Requiere atención|Sin alertas|Todavía no hay productos/ })
    .or(page.getByText('Todavía no hay productos'))
    .first()
    .waitFor();
}

async function stock(productName) {
  const { rows } = await db.pool.query(
    `SELECT coalesce(sum(m.quantity), 0)::text AS stock FROM products p
       LEFT JOIN batches b ON b.product_id = p.id AND b.branch_id = $2
       LEFT JOIN movements m ON m.batch_id = b.id
      WHERE p.name = $1`,
    [productName, data.b1],
  );
  return rows[0].stock;
}

test('el cajero crea un producto, registra entradas por lote y una salida que toma primero el lote que vence antes', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');

  await page.getByRole('button', { name: 'Crear el primer producto' }).click();
  const modal = page.getByRole('dialog', { name: 'Nuevo producto' });
  await modal.getByLabel('Nombre').fill('Alimento cachorro');
  await modal.getByRole('combobox', { name: 'Categoría' }).press('Enter');
  await page.getByRole('option', { name: 'Alimento' }).click();
  await modal.getByRole('combobox', { name: 'Unidad de medida' }).click();
  await page.getByRole('option', { name: 'libra' }).click();
  await modal.getByLabel('Precio de venta').fill('38.50');
  await modal.getByRole('checkbox', { name: /fracción/ }).click();
  await modal.getByRole('checkbox', { name: /vencimiento/ }).click();
  await modal.getByRole('button', { name: 'Crear producto' }).click();
  await page.getByRole('heading', { name: 'Alimento cachorro' }).waitFor();

  for (const [quantity, lot, expires] of [
    ['10', 'L-B', '2027-08-01'],
    ['4.5', 'L-A', '2027-01-15'],
  ]) {
    await page.getByRole('button', { name: 'Registrar entrada' }).click();
    const entry = page.getByRole('dialog');
    await entry.getByLabel(/Cantidad/).fill(quantity);
    await entry.getByLabel('Lote').fill(lot);
    await entry.getByRole('textbox', { name: /Fecha de vencimiento/ }).fill(expires);
    await entry.getByRole('button', { name: 'Guardar entrada' }).click();
    await entry.waitFor({ state: 'detached' });
  }
  assert.equal(await stock('Alimento cachorro'), '14.500');

  await page.getByRole('button', { name: 'Registrar salida' }).click();
  const out = page.getByRole('dialog');
  await out.getByLabel(/Cantidad/).fill('20');
  await out.getByRole('button', { name: 'Guardar salida' }).click();
  await out.getByText('No hay suficiente existencia. Disponible: 14.5 libras.').waitFor();
  await out.getByLabel(/Cantidad/).fill('5');
  await out.getByRole('button', { name: 'Guardar salida' }).click();
  await out.waitFor({ state: 'detached' });
  assert.equal(await stock('Alimento cachorro'), '9.500');

  const lots = page.locator('table').first();
  await lots.getByRole('cell', { name: 'L-B', exact: true }).waitFor();
  assert.equal(await lots.getByRole('cell', { name: 'L-A' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('sin conexión un formulario que no es entrada ni salida conserva lo escrito y al reintentar guarda', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('link', { name: 'Alimento cachorro' }).click();
  await page.getByRole('button', { name: 'Editar producto' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Precio de venta').fill('41.25');

  await context.setOffline(true);
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await dialog
    .getByText('Sin conexión con el servidor. Lo escrito sigue en el formulario; volver a guardar cuando regrese el internet.')
    .waitFor();
  assert.equal(await dialog.getByLabel('Precio de venta').inputValue(), '41.25');
  await page.getByText(/Las entradas y salidas se guardan en este navegador/).waitFor();

  await context.setOffline(false);
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await dialog.waitFor({ state: 'detached' });
  const { rows } = await db.pool.query(
    `SELECT pp.sale_price_cents FROM product_prices pp JOIN products p ON p.id = pp.product_id WHERE p.name = 'Alimento cachorro' AND pp.branch_id = $1`,
    [data.b1],
  );
  assert.equal(Number(rows[0].sale_price_cents), 4125);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el superadmin anula una salida desde Movimientos y la existencia vuelve', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'super', 'super12345');
  await page.getByRole('link', { name: 'Movimientos' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Salida' });
  await row.getByRole('button', { name: 'Anular' }).click();
  const dialog = page.getByRole('dialog', { name: 'Anular operación' });
  await dialog.getByRole('button', { name: 'Anular' }).click();
  await dialog.getByText('Ingresar el motivo de la anulación.').waitFor();
  await dialog.getByLabel('Motivo de la anulación').fill('Se registró dos veces');
  await dialog.getByRole('button', { name: 'Anular' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByText(/Anulada \d{4}-\d{2}-\d{2}/).waitFor();
  assert.equal(await stock('Alimento cachorro'), '14.500');
  assert.deepEqual(errors, []);
  await context.close();
});

test('un formulario con datos pide confirmación antes de cerrarse con Esc', async () => {
  const { page, context } = await openPage();
  await login(page, 'super', 'super12345');
  await page.keyboard.press('Alt+E');
  const dialog = page.getByRole('dialog', { name: 'Registrar entrada' });
  await dialog.getByLabel(/Cantidad/).fill('3');
  await page.keyboard.press('Escape');
  await dialog.getByText('Hay cambios sin guardar.').waitFor();
  await dialog.getByRole('button', { name: 'Seguir editando' }).click();
  assert.equal(await dialog.getByLabel(/Cantidad/).inputValue(), '3');
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Descartar cambios' }).click();
  await dialog.waitFor({ state: 'detached' });
  await context.close();
});

test('si la sesión vence con un formulario abierto, el login queda al frente y al volver a entrar el formulario sigue con lo escrito', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('link', { name: 'Alimento cachorro' }).click();
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog');
  await entry.getByLabel(/Cantidad/).fill('1,000');
  await entry.getByRole('textbox', { name: /Fecha de vencimiento/ }).fill('2027-08-01');
  await entry.getByLabel('Lote').fill('L-B');

  await db.pool.query(`UPDATE sessions SET last_seen_at = now() - interval '31 minutes' WHERE ended_at IS NULL`);
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await page.getByText(/el formulario vuelve con lo escrito/).waitFor();
  assert.equal(await entry.isVisible(), false);
  assert.equal(await page.getByLabel('Usuario').evaluate((el) => el === document.activeElement), true);

  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await entry.getByText(/Sesión iniciada de nuevo/).waitFor();
  assert.equal(await entry.getByLabel(/Cantidad/).inputValue(), '1,000');
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await entry.waitFor({ state: 'detached' });
  await page.getByText('Entrada guardada: 1,000 libras de Alimento cachorro.').waitFor();
  assert.equal(await stock('Alimento cachorro'), '1014.500');
  assert.deepEqual(errors, []);
  await context.close();
});

test('un nombre largo sin espacios no ensancha la página ni la tabla en el celular', async () => {
  const name = 'X'.repeat(120);
  await db.pool.query(
    `INSERT INTO products (name, category_id, unit, created_by, branch_id)
     VALUES ($1, $2, 'unidad', (SELECT id FROM users WHERE username = 'super'), $3)`,
    [name, data.categoryId, data.b1],
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('link', { name }).waitFor();
  const fits = await page.evaluate(() => {
    const wrap = document.querySelector('.table-wrap');
    return document.documentElement.scrollWidth <= window.innerWidth && wrap.scrollWidth <= wrap.clientWidth;
  });
  assert.equal(fits, true);
  await context.close();
});

test('el cajero corrige la fecha de vencimiento de un lote desde el detalle del producto', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('link', { name: 'Alimento cachorro' }).click();
  const before = await stock('Alimento cachorro');
  await page.getByRole('button', { name: 'Corregir lote L-B' }).click();
  const dialog = page.getByRole('dialog', { name: /Corregir lote/ });
  const date = dialog.getByRole('textbox', { name: /Fecha de vencimiento/ });
  assert.equal(await date.inputValue(), '2027-08-01');
  await date.fill('');
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await dialog.getByText('Este producto vence: seleccionar la fecha de vencimiento.').waitFor();
  await date.fill('2027-09-30');
  await dialog.getByLabel('Lote').fill('L-B2');
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await dialog.getByText('Ingresar el motivo de la corrección.').waitFor();
  await dialog.getByLabel('Motivo de la corrección').fill('La fecha se escribió mal');
  await dialog.getByRole('button', { name: 'Guardar cambios' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByText('Lote corregido.').waitFor();
  const lots = page.locator('table').first();
  await lots.getByRole('cell', { name: 'L-B2', exact: true }).waitFor();
  await lots.getByText('2027-09-30').waitFor();
  assert.equal(await stock('Alimento cachorro'), before);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el detalle del producto muestra los lotes terminados al abrir la sección', async () => {
  const api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
  const created = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Pipeta gato',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: true,
    salePrice: '120',
  });
  const productId = created.data.id;
  await api.post('/api/operations/entry', {
    id: newId(),
    productId,
    quantity: '3',
    lotCode: 'PG-1',
    expiresOn: '2027-04-01',
    reason: 'Compra',
  });
  await api.post('/api/operations/output', { id: newId(), productId, quantity: '3', reason: 'Venta' });

  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  const toggle = page.getByRole('button', { name: 'Mostrar lotes terminados' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  const section = page.locator('#finished-batches');
  await section.getByRole('cell', { name: 'PG-1', exact: true }).waitFor();
  await section.getByRole('cell', { name: '3 unidades' }).waitFor();
  await page.getByRole('button', { name: 'Ocultar lotes terminados' }).click();
  assert.equal(await section.isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el inventario se ordena con un clic en el encabezado y lo recuerda al volver del detalle', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/inventario`);
  const table = page.getByRole('table', { name: 'Inventario' });
  const firstProduct = () => table.locator('tbody tr').first().locator('.cell-title').innerText();
  const stockHeader = table.getByRole('columnheader', { name: 'Existencia' });
  assert.equal(await stockHeader.getAttribute('aria-sort'), 'none');

  await stockHeader.getByRole('button').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('th[aria-sort="ascending"]'));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.sortKey), 'stock');
  assert.equal(await firstProduct(), 'Pipeta gato');
  assert.equal(await page.getByRole('combobox', { name: 'Ordenar por' }).innerText(), 'Existencia (menor primero)');

  await table.getByRole('columnheader', { name: 'Existencia' }).getByRole('button').click();
  await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]'));
  assert.equal(await firstProduct(), 'Alimento cachorro');

  await table.getByRole('link', { name: 'Alimento cachorro' }).click();
  await page.getByRole('heading', { name: 'Alimento cachorro' }).waitFor();
  await page.getByRole('link', { name: 'Volver al inventario' }).click();
  await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]'));
  assert.equal(await firstProduct(), 'Alimento cachorro');
  assert.deepEqual(errors, []);
  await context.close();
});
