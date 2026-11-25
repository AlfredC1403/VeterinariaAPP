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
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const created = await superadmin.post('/api/products', {
    branchId: data.b2,
    name: 'Desparasitante',
    categoryId: data.categoryId,
    unit: 'unidad',
    salePrice: '80',
  });
  await superadmin.post('/api/operations/entry', {
    id: newId(),
    branchId: data.b2,
    productId: created.data.id,
    quantity: '4',
    reason: 'Compra',
  });
  // Una venta para que la gráfica de ventas de Reportes tenga un día con valor.
  await superadmin.post('/api/operations/output', {
    id: newId(),
    branchId: data.b2,
    productId: created.data.id,
    quantity: '1',
    reason: 'Venta',
  });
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

test('el administrador crea un producto con existencia en la sucursal que elige y no ve la auditoría', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');

  const branch = page.getByRole('combobox', { name: 'Sucursal' });
  await branch.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), ['Sucursal A', 'Sucursal B']);
  await page.getByRole('option', { name: 'Sucursal A' }).click();

  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.getByRole('link', { name: 'Auditoría' }).count(), 0);
  // Administración solo le muestra Categorías y unidades; la dirección de la auditoría lleva ahí.
  await page.goto(`${server.baseUrl}/#/admin/auditoria`);
  const tabs = page.getByRole('navigation', { name: 'Secciones de administración' });
  await tabs.getByRole('link', { name: 'Categorías y unidades' }).waitFor();
  assert.deepEqual(await tabs.getByRole('link').allTextContents(), ['Categorías y unidades']);

  await nav.getByRole('link', { name: 'Inventario' }).click();
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  // Solo en Sucursal B: se quita la marca de la otra.
  await dialog.getByRole('checkbox', { name: 'Sucursal A' }).click();
  await dialog.getByLabel('Nombre del producto').fill('Vacuna triple');
  await dialog.getByLabel('Código del producto').fill('VT-1');
  await dialog.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option').first().click();
  await dialog.getByLabel('Precio de costo').fill('120.50');
  await dialog.getByLabel('Precio de venta').fill('180');
  await dialog.getByLabel('Cantidad en Sucursal B').fill('6');
  await dialog.getByRole('checkbox', { name: 'Tiene fecha de vencimiento' }).click();
  await dialog.getByRole('button', { name: 'Crear producto' }).click();
  await dialog.getByText('Este producto vence: seleccionar la fecha de vencimiento.').waitFor();
  await dialog.getByLabel('Fecha de vencimiento', { exact: true }).fill('2020-01-01');
  await dialog.getByText('La fecha de vencimiento 2020-01-01 ya pasó.', { exact: false }).waitFor();
  await dialog.getByLabel('Fecha de vencimiento', { exact: true }).fill('2027-08-01');
  await dialog.getByText('ya pasó', { exact: false }).waitFor({ state: 'hidden' });
  await dialog.getByRole('button', { name: 'Crear producto' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByText('Producto creado en Sucursal B: Vacuna triple.', { exact: false }).waitFor();

  const created = (
    await db.pool.query(
      `SELECT p.branch_id, sum(m.quantity)::text AS stock, max(m.unit_cost_cents) AS cost, max(o.reason) AS reason
         FROM products p JOIN operations o ON o.product_id = p.id JOIN movements m ON m.operation_id = o.id
        WHERE p.name = 'Vacuna triple' GROUP BY p.branch_id`,
    )
  ).rows;
  assert.deepEqual(created, [{ branch_id: data.b2, stock: '6.000', cost: '12050', reason: 'Inventario inicial' }]);

  await branch.click();
  await page.getByRole('option', { name: 'Sucursal B' }).click();
  await page.getByRole('link', { name: 'Vacuna triple' }).click();
  await page.getByRole('heading', { name: 'Vacuna triple' }).waitFor();
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog');
  assert.equal(await entry.getByLabel('Precio de costo').inputValue(), '120.50');
  assert.deepEqual(errors, []);
  await context.close();
});

test('el superadmin crea el administrador del dueño y un cajero con su sucursal', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'super', 'super12345');
  await page.getByRole('link', { name: 'Administración' }).click();
  await page.getByRole('heading', { name: 'Administración' }).waitFor();

  for (const user of [
    { fullName: 'Dueño del negocio', username: 'dueno.web', role: 'Administrador' },
    { fullName: 'Cajera Sucursal B', username: 'caja.b', role: 'Cajero', branch: 'Sucursal B' },
  ]) {
    await page.getByRole('button', { name: 'Nuevo usuario' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo usuario' });
    await dialog.getByLabel('Nombre de la persona').fill(user.fullName);
    await dialog.getByLabel('Usuario para entrar').fill(user.username);
    await dialog.getByText('Administrador: registra y ajusta en todas las sucursales, ve los reportes', { exact: false }).waitFor();
    await dialog.getByRole('combobox', { name: 'Rol' }).click();
    await page.getByRole('option', { name: user.role, exact: true }).click();
    const branch = dialog.getByRole('combobox', { name: 'Sucursal' });
    assert.equal(await branch.isVisible(), Boolean(user.branch));
    if (user.branch) {
      await branch.click();
      await page.getByRole('option', { name: user.branch }).click();
    }
    await dialog.getByLabel('Contraseña').fill('clave1234');
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('row').filter({ hasText: user.username }).waitFor();
  }

  const rows = (
    await db.pool.query(`SELECT username, role, branch_id FROM users WHERE username IN ('dueno.web', 'caja.b') ORDER BY username`)
  ).rows;
  assert.deepEqual(rows, [
    { username: 'caja.b', role: 'cashier', branch_id: data.b2 },
    { username: 'dueno.web', role: 'admin', branch_id: null },
  ]);

  // El último superadmin no se desactiva, y el aviso sale junto a la casilla que se cambió.
  await page
    .getByRole('row')
    .filter({ hasText: 'super' })
    .filter({ hasText: 'Superadmin' })
    .first()
    .getByRole('button', { name: 'Editar' })
    .click();
  const edit = page.getByRole('dialog', { name: /Editar usuario/ });
  await edit.getByRole('checkbox', { name: 'Usuario activo' }).click();
  await edit.getByRole('button', { name: 'Guardar cambios' }).click();
  const activeBlock = edit.locator('.span-2').filter({ has: page.getByRole('checkbox', { name: 'Usuario activo' }) });
  await activeBlock.getByText('Tiene que quedar al menos un superadmin activo.').waitFor();
  assert.equal(await edit.getByText('Tiene que quedar al menos un superadmin activo.').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el administrador agrega una unidad y la usa en un producto nuevo', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Administración' }).click();
  await page.getByRole('heading', { name: 'Unidades' }).waitFor();

  await page.getByRole('button', { name: 'Agregar unidad' }).click();
  await page.getByText('Ingresar el nombre de la unidad.').waitFor();
  await page.getByLabel('Nueva unidad de medida').fill('Galón');
  await page.getByRole('button', { name: 'Agregar unidad' }).click();
  await page.getByText('Unidad agregada.').waitFor();
  await page.getByText('galón', { exact: false }).first().waitFor();
  await page.getByLabel('Nueva unidad de medida').fill('GALÓN');
  await page.getByRole('button', { name: 'Agregar unidad' }).click();
  const duplicate = page.getByText('Ya existe una unidad con ese nombre. Elegirla en la lista al crear el producto.');
  await duplicate.waitFor();
  // El error se va al corregir el nombre.
  await page.getByLabel('Nueva unidad de medida').pressSequentially('S');
  await duplicate.waitFor({ state: 'detached' });

  await page.getByLabel('Nueva categoría').fill('Higiene');
  await page.getByRole('button', { name: 'Agregar categoría' }).click();
  await page.getByText('Categoría agregada.').waitFor();

  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Inventario' }).click();
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  await dialog.getByRole('combobox', { name: 'Unidad de medida' }).click();
  await page.getByRole('option', { name: 'galón' }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Higiene' }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('el administrador ve el tablero de Reportes y lo filtra por sucursal, fechas y categoría', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Reportes' }).click();
  await page.locator('.stat-grid').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Reportes', exact: true }).last().getAttribute('aria-current'), 'page');
  for (const title of [
    'Ventas por día',
    'Ventas del período por sucursal',
    'Valor al costo por sucursal',
    'Valor al costo por categoría',
  ]) {
    await page.getByRole('figure', { name: title }).waitFor();
  }

  // Las flechas recorren los días de la gráfica de ventas y muestran el valor de cada uno.
  const plot = page.getByRole('group', { name: /Ventas por día/ });
  await plot.focus();
  await page.keyboard.press('Home');
  const tooltip = plot.locator('.chart-tooltip');
  await tooltip.waitFor();
  assert.match(await tooltip.textContent(), /L [\d,]+\.\d{2}\d{4}-\d{2}-01/);
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });

  // Con una sola sucursal desaparecen las gráficas por sucursal.
  const filters = page.getByRole('group', { name: 'Filtros de los reportes' });
  await filters.getByRole('combobox', { name: 'Sucursal' }).click();
  await page.getByRole('option', { name: 'Sucursal B' }).click();
  await page.getByRole('figure', { name: 'Valor al costo por sucursal' }).waitFor({ state: 'detached' });
  await page.getByRole('figure', { name: 'Ventas por día' }).waitFor();

  // El filtro se conserva en la pestaña Detalle, que muestra solo esa sucursal.
  await page.getByRole('link', { name: 'Detalle' }).click();
  const stock = page.getByRole('table', { name: 'Existencia por sucursal' });
  await stock.waitFor();
  assert.deepEqual(await stock.getByRole('columnheader').allTextContents(), ['Dato', 'Sucursal B']);
  const products = page.getByRole('table', { name: 'Productos' });
  await products.getByRole('row').filter({ hasText: 'Desparasitante' }).waitFor();
  await page.getByRole('searchbox', { name: 'Buscar producto' }).fill('no existe');
  await page.getByText('Ningún producto coincide con la búsqueda.').waitFor();
  await page.getByRole('searchbox', { name: 'Buscar producto' }).fill('');
  await products.waitFor();

  // Con Hasta antes de Desde no quedan los datos del período anterior; al corregir vuelven.
  const to = filters.getByRole('textbox', { name: 'Hasta' });
  const previousTo = await to.inputValue();
  await to.fill('2000-01-01');
  await to.press('Tab');
  await page.getByText('La fecha Hasta tiene que ser igual o posterior a Desde.').waitFor();
  await page.getByText('Corregir las fechas para ver los reportes.').waitFor();
  assert.equal(await stock.count(), 0);
  // Cambiar la categoría con la fecha con error no vuelve a cargar los reportes.
  const reportRequests = [];
  page.on('request', (request) => request.url().includes('/api/reports/') && reportRequests.push(request.url()));
  await filters.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Vacunas' }).click();
  await filters.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Todas las categorías' }).click();
  await page.waitForTimeout(300);
  assert.deepEqual(reportRequests, []);
  await page.getByText('Corregir las fechas para ver los reportes.').waitFor();
  await to.fill(previousTo);
  await to.press('Tab');
  await stock.waitFor();

  // El período puede ser de hasta 5 años.
  const from = filters.getByRole('textbox', { name: 'Desde' });
  const previousFrom = await from.inputValue();
  await from.fill('2000-01-01');
  await from.press('Tab');
  await page.getByText('El período puede ser de hasta 5 años. Elegir una fecha Desde más reciente.').waitFor();
  await page.getByText('Corregir las fechas para ver los reportes.').waitFor();
  await from.fill(previousFrom);
  await from.press('Tab');
  await stock.waitFor();

  // Una categoría sin productos en esa sucursal lo dice, y se puede volver a todas.
  await filters.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Vacunas' }).click();
  await page.getByText('No hay productos activos con estos filtros. Elegir otra sucursal u otra categoría.').waitFor();
  await filters.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Todas las categorías' }).click();
  await filters.getByRole('combobox', { name: 'Sucursal' }).click();
  await page.getByRole('option', { name: 'Todas las sucursales' }).click();
  await stock.getByRole('columnheader', { name: 'Total' }).waitFor();

  // Sucursal B tiene un producto activo: el enlace abre el inventario de B.
  await stock.getByRole('row').filter({ hasText: 'Productos activos' }).getByRole('link').last().click();
  await page.getByRole('heading', { name: 'Inventario' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Sucursal' }).textContent(), 'Sucursal B');
  await page.getByRole('link', { name: 'Desparasitante' }).waitFor();
  assert.ok(!page.url().includes('sucursal='), page.url());
  assert.deepEqual(errors, []);
  await context.close();
});

test('el cajero no ve Reportes ni Administración', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await login(page, 'caja', 'caja12345');
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.getByRole('link', { name: 'Reportes' }).count(), 0);
  assert.equal(await nav.getByRole('link', { name: 'Administración' }).count(), 0);
  await page.goto(`${server.baseUrl}/#/reportes`);
  await page.getByRole('heading', { name: 'Inicio' }).waitFor();
  await context.close();
});

test('el administrador renombra y desactiva una categoría desde su tabla', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');
  await page.goto(`${server.baseUrl}/#/admin/catalogos`);
  const categories = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Categorías' }) });
  const row = categories.getByRole('row').filter({ hasText: 'Accesorios' });
  await row.waitFor();

  await row.getByRole('button', { name: 'Cambiar nombre' }).click();
  const rename = page.getByRole('dialog', { name: 'Cambiar nombre: Accesorios' });
  await rename.getByLabel('Nombre de la categoría').fill('Medicinas');
  await rename.getByRole('button', { name: 'Guardar nombre' }).click();
  await rename.getByText('Ya existe otra categoría con ese nombre. Escribir un nombre distinto.').waitFor();
  await rename.getByLabel('Nombre de la categoría').fill('Accesorios y collares');
  await rename.getByRole('button', { name: 'Guardar nombre' }).click();
  await rename.waitFor({ state: 'detached' });
  await page.getByText('Nombre de la categoría cambiado.').waitFor();
  assert.equal(await page.locator('.toast', { hasText: 'Nombre de la categoría cambiado.' }).count(), 1);

  const renamed = categories.getByRole('row').filter({ hasText: 'Accesorios y collares' });
  await renamed.getByRole('button', { name: 'Desactivar' }).click();
  const confirm = page.getByRole('dialog', { name: 'Desactivar categoría: Accesorios y collares' });
  await confirm.getByText('No se podrá elegir al crear o editar otros productos.', { exact: false }).waitFor();
  await confirm.getByRole('button', { name: 'Desactivar' }).click();
  await confirm.waitFor({ state: 'detached' });
  await renamed.getByText('Desactivada').waitFor();
  await renamed.getByRole('button', { name: 'Activar' }).waitFor();

  await page.goto(`${server.baseUrl}/#/inventario`);
  // En el filtro del inventario solo aparece marcada, y solo si algún producto activo la usa.
  await page.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Medicinas' }).waitFor();
  assert.equal(await page.getByRole('option', { name: 'Accesorios y collares', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  await page.getByRole('dialog', { name: 'Nuevo producto' }).getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name: 'Medicinas' }).waitFor();
  assert.equal(await page.getByRole('option', { name: 'Accesorios y collares' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
