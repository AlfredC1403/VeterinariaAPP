import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { todayLocal } from '../../public/js/shared/format.js';
import { addDays, fromIso, toIso } from '../../public/js/shared/calendar.js';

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

test('Vencimientos lista los lotes por vencer de la sucursal, filtra y descarga el CSV', async () => {
  const api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
  const created = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Vacuna rabia',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: true,
    salePrice: '150',
    cost: '90',
  });
  // La fecha se cuenta desde el día local de la sucursal: en UTC, de noche ya es el día siguiente.
  const soon = toIso(addDays(fromIso(todayLocal(TEST_CONFIG.timeZone)), 10));
  await api.post('/api/operations/entry', {
    id: newId(),
    productId: created.data.id,
    quantity: '4',
    lotCode: 'VR-10',
    expiresOn: soon,
    reason: 'Compra',
  });
  const retired = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Vacuna retirada',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: true,
  });
  await api.post('/api/operations/entry', {
    id: newId(),
    productId: retired.data.id,
    quantity: '1',
    lotCode: 'VRET',
    expiresOn: new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10),
    reason: 'Compra',
  });
  await db.pool.query('UPDATE products SET active = false WHERE id = $1', [retired.data.id]);
  const { page, context, errors } = await openPage();
  const statusFits = () =>
    page.getByRole('combobox', { name: 'Estado' }).evaluate((el) => {
      const value = el.querySelector('.select-value');
      return value.scrollWidth <= value.clientWidth;
    });

  await login(page, 'caja', 'caja12345');
  await page.getByRole('link', { name: 'Vencimientos' }).click();
  await page.getByRole('heading', { name: 'Vencimientos' }).waitFor();
  const table = page.getByRole('table', { name: 'Lotes por vencer' });
  await table.getByRole('cell', { name: 'VR-10', exact: true }).waitFor();
  await table.getByText('Faltan 10 días').waitFor();
  await table.getByRole('cell', { name: 'L 360.00' }).waitFor();
  assert.ok(await statusFits(), 'la opción de Estado se ve completa');

  await page.getByRole('combobox', { name: 'Estado' }).click();
  await page.getByRole('option', { name: 'Vencidos', exact: true }).click();
  await page.getByText('Ningún lote con existencia coincide con la búsqueda o los filtros.').waitFor();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await table.getByRole('cell', { name: 'VR-10', exact: true }).waitFor();
  assert.match(await page.getByRole('combobox', { name: 'Estado' }).innerText(), /^Vencidos y que vencen en \d+ días o menos$/);

  await page.getByRole('combobox', { name: 'Estado' }).click();
  await page.getByRole('option', { name: 'Todos los lotes con fecha' }).click();
  await table.locator('tbody tr').nth(1).waitFor();
  await table
    .getByRole('row', { name: /Vacuna retirada/ })
    .getByText('Desactivado')
    .waitFor();
  await page.getByLabel('Buscar').fill('vr-10');
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 1);
  await table.getByRole('cell', { name: 'VR-10', exact: true }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Descargar lista (CSV)' }).click(),
  ]);
  assert.match(download.suggestedFilename(), /^lotes-por-vencer-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await (await download.createReadStream()).toArray();
  const lines = Buffer.concat(csv).toString('utf8').trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Vacuna rabia,Medicinas,unidad,VR-10,\d{4}-\d{2}-\d{2},Vence pronto,/);

  await table.getByRole('link', { name: 'Vacuna rabia' }).click();
  await page.getByRole('heading', { name: 'Vacuna rabia' }).waitFor();
  await page.getByRole('link', { name: 'Volver a Vencimientos' }).click();
  await page.getByRole('heading', { name: 'Vencimientos' }).waitFor();
  await table.getByRole('cell', { name: 'VR-10', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Buscar').inputValue(), 'vr-10');
  assert.equal(await table.locator('tbody tr').count(), 1);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await statusFits(), 'la opción de Estado se ve completa en el celular');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sin desplazamiento horizontal');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Movimientos busca por lote, filtra por motivo y usuario, y descarga solo lo filtrado', async () => {
  const api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
  const created = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Shampoo avena',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: true,
    salePrice: '120',
    cost: '70',
  });
  const productId = created.data.id;
  await api.post('/api/operations/entry', {
    id: newId(),
    productId,
    quantity: '6',
    lotCode: 'SH-77',
    expiresOn: '2099-05-01',
    reason: 'Compra',
  });
  await api.post('/api/operations/output', { id: newId(), productId, quantity: '1', reason: 'Merma o daño' });
  await api.post('/api/operations/output', { id: newId(), productId, quantity: '2', reason: 'Venta' });

  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('heading', { name: 'Movimientos' }).waitFor();
  const table = page.getByRole('table', { name: 'Movimientos' });
  await page.getByLabel('Buscar').fill('sh-77');
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 3);

  await page.getByRole('combobox', { name: 'Motivo' }).click();
  await page.getByRole('option', { name: 'Merma o daño' }).click();
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 1);
  await table.getByRole('cell', { name: 'Merma o daño' }).waitFor();

  await page.getByRole('combobox', { name: 'Usuario' }).click();
  await page.getByRole('option', { name: 'Cajero A' }).click();
  await table.getByRole('cell', { name: 'Merma o daño' }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Descargar movimientos (CSV)' }).click(),
  ]);
  const csv = await (await download.createReadStream()).toArray();
  const lines = Buffer.concat(csv).toString('utf8').trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Shampoo avena/);
  assert.match(lines[1], /Merma o daño/);

  await page.getByRole('combobox', { name: 'Motivo' }).click();
  await page.getByRole('option', { name: 'Compra' }).click();
  await table.getByRole('cell', { name: 'Compra' }).waitFor();
  await page.getByLabel('Buscar').fill('no existe este lote');
  await page.getByText('No hay movimientos con estos filtros.').waitFor();
  // Con teclado: el botón desaparece y el foco tiene que quedar en Buscar.
  await page.getByRole('button', { name: 'Quitar filtros' }).focus();
  await page.keyboard.press('Enter');
  await table.getByRole('cell', { name: 'Venta' }).first().waitFor();
  assert.ok((await table.locator('tbody tr').count()) >= 3);
  assert.equal(await page.getByLabel('Buscar').inputValue(), '');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('placeholder')), 'Producto, código o lote');

  // Descargar justo después de escribir usa lo escrito, sin esperar a que la lista se actualice.
  await page.getByLabel('Buscar').fill('sh-77');
  const [quick] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Descargar movimientos (CSV)' }).click(),
  ]);
  const quickLines = Buffer.concat(await (await quick.createReadStream()).toArray())
    .toString('utf8')
    .trim()
    .split('\r\n');
  assert.equal(quickLines.length, 4);
  assert.ok(quickLines.slice(1).every((line) => line.includes('SH-77')));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Movimientos no deja aplicado un usuario que el selector no muestra y recarga la lista de usuarios', async () => {
  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('combobox', { name: 'Usuario' }).click();
  await page.getByRole('option', { name: 'Cajero A' }).click();
  await page.getByRole('link', { name: 'Inicio' }).click();

  await page.route('**/api/operations/users**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  const userIds = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/operations?')) userIds.push(new URL(req.url()).searchParams.get('userId'));
  });
  await page.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('table', { name: 'Movimientos' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Usuario' }).innerText(), 'Todos');
  assert.deepEqual(userIds, [null]);

  // Cuando el servidor vuelve, la siguiente carga de la lista trae a los usuarios.
  await page.unroute('**/api/operations/users**');
  await page.getByRole('combobox', { name: 'Tipo' }).click();
  await page.getByRole('option', { name: 'Salidas' }).click();
  await page.getByRole('combobox', { name: 'Usuario' }).click();
  await page.getByRole('option', { name: 'Cajero A' }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('una entrada olvidada se registra con el día en que pasó y Movimientos la muestra en ese día', async () => {
  const api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
  const created = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Arena para gato',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: false,
    salePrice: '80',
    cost: '50',
  });
  const daysAgo = (days) => toIso(addDays(fromIso(todayLocal(TEST_CONFIG.timeZone)), -days));

  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/producto/${created.data.id}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  const date = entry.getByRole('textbox', { name: 'Fecha de la operación' });
  assert.equal(await date.inputValue(), todayLocal(TEST_CONFIG.timeZone));
  await entry.getByLabel(/Cantidad/).fill('3');
  // El error aparece al salir del campo, sin esperar a Guardar.
  await date.fill(daysAgo(40));
  await date.press('Tab');
  await entry.getByText(`Elegir una fecha desde ${daysAgo(31)}.`, { exact: false }).waitFor();
  assert.equal(await date.getAttribute('aria-invalid'), 'true');
  // Borrada no se guarda con hoy: pide elegirla.
  await date.fill('');
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await entry.getByText('Elegir la fecha de la operación.').waitFor();
  assert.equal(await entry.isVisible(), true);
  await date.fill(daysAgo(2));
  await date.press('Tab');
  await entry.getByText('Elegir la fecha de la operación.').waitFor({ state: 'detached' });
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await entry.waitFor({ state: 'detached' });

  await page.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('heading', { name: 'Movimientos' }).waitFor();
  await page.getByLabel('Buscar').fill('Arena para gato');
  const table = page.getByRole('table', { name: 'Movimientos' });
  const row = table.locator('tbody tr').filter({ hasText: 'Arena para gato' });
  await row.waitFor();
  assert.match(await row.textContent(), new RegExp(`${daysAgo(2)} .*Subida ${todayLocal(TEST_CONFIG.timeZone)}`));
  assert.deepEqual(errors, []);
  await context.close();
});

test('una entrada con la cantidad equivocada se corrige desde Movimientos y la existencia queda bien', async () => {
  const api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
  const created = await api.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Collar reflectivo',
    categoryId: data.categoryId,
    unit: 'unidad',
    tracksExpiry: false,
    salePrice: '60',
    cost: '30',
  });
  const productId = created.data.id;
  await api.post('/api/operations/entry', { id: newId(), productId, quantity: '40', unitCost: '30', reason: 'Compra' });

  const { page, context, errors } = await openPage();
  await login(page, 'caja', 'caja12345');
  await page.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByLabel('Buscar').fill('Collar reflectivo');
  const table = page.getByRole('table', { name: 'Movimientos' });
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 1);
  await table.getByRole('button', { name: 'Corregir entrada de Collar reflectivo' }).click();
  const modal = page.getByRole('dialog', { name: 'Corregir entrada: Collar reflectivo' });
  await modal.getByText('por 40 unidades, sin lote, queda anulada', { exact: false }).waitFor();
  assert.equal(await modal.getByLabel(/Cantidad/).inputValue(), '40');
  await modal.getByLabel(/Cantidad/).fill('4');
  await modal.getByRole('button', { name: 'Guardar corrección' }).click();
  await modal.getByText('Escribir por qué se corrige.').waitFor();
  await modal.getByLabel('Por qué se corrige').fill('Se escribió un cero de más');
  await modal.getByRole('button', { name: 'Guardar corrección' }).click();
  await modal.waitFor({ state: 'detached' });

  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 3);
  await table.getByText(/^Corregida /).waitFor();
  await table.getByText('Corrige un registro anterior').waitFor();
  await table.getByText('Anulación por corrección').waitFor();
  await table.getByText('Corrección: Se escribió un cero de más').waitFor();
  assert.equal((await api.get(`/api/products/${productId}?branchId=${data.b1}`)).data.stock, 4000);

  // En el teléfono, Cantidad y Precio de costo van lado a lado y nada se sale de la pantalla.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await table.getByRole('button', { name: 'Corregir entrada de Collar reflectivo' }).click();
    const small = page.getByRole('dialog', { name: 'Corregir entrada: Collar reflectivo' });
    const layout = await small.evaluate((dialog) => {
      const box = (label) => [...dialog.querySelectorAll('.field')].find((f) => f.textContent.includes(label)).getBoundingClientRect();
      const quantity = box('Cantidad');
      const cost = box('Precio de costo');
      return {
        sideBySide: Math.abs(quantity.top - cost.top) < 1 && quantity.right <= cost.left,
        fits: document.documentElement.scrollWidth <= window.innerWidth && dialog.scrollWidth <= dialog.clientWidth,
      };
    });
    assert.deepEqual(layout, { sideBySide: true, fits: true }, `a ${width} px`);
    await small.getByRole('button', { name: 'Cancelar' }).click();
    await small.waitFor({ state: 'detached' });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Con el producto desactivado ya no se ofrece Corregir.
  await db.pool.query('UPDATE products SET active = false WHERE id = $1', [productId]);
  await page.getByLabel('Buscar').fill('reflectivo');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('table tbody tr').length === 3 &&
      ![...document.querySelectorAll('table tbody button')].some((b) => b.textContent === 'Corregir'),
  );
  assert.equal(await table.getByRole('button', { name: /^Corregir/ }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
