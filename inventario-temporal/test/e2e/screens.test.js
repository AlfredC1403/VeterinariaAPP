import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let data;
let cashier;
let productId;

const LONG_NAME = 'Champúdermatológicoconclorhexidinaalcuatroporcientoparaperrosygatosyotrosanimalesdecompañía'.slice(0, 120);
const LONG_CODE = 'CODIGOMUYLARGOSINESPACIOSPARAPROBAR12345';

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const created = await cashier.post('/api/products', {
    branchId: data.b1,
    name: LONG_NAME,
    code: LONG_CODE,
    categoryId: data.categoryId,
    unit: 'unidad',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  productId = created.data.id;
  for (let i = 0; i < 3; i += 1) {
    await cashier.post('/api/operations/entry', { id: newId(), branchId: data.b1, productId, quantity: '5', reason: 'Compra' });
  }
  await cashier.post('/api/operations/output', { id: newId(), branchId: data.b1, productId, quantity: '1', reason: 'Venta' });
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function open(username, password, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main').waitFor();
  return { page, context, errors };
}

test('una respuesta lenta de un filtro anterior no reemplaza la del filtro elegido después', async () => {
  const { page, context, errors } = await open('caja', 'caja12345');
  // La lista sin filtro de tipo tarda; la de salidas responde enseguida.
  await page.route('**/api/operations?*', async (route) => {
    if (!new URL(route.request().url()).searchParams.get('kind')) await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const slow = page.waitForResponse((r) => r.url().includes('/api/operations?') && !new URL(r.url()).searchParams.get('kind'));
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('combobox', { name: 'Tipo' }).click();
  await page.getByRole('option', { name: 'Salidas' }).click();
  await slow;
  // Margen para que la respuesta lenta termine de pintarse si no se descartara.
  await page.waitForTimeout(200);
  const kinds = await page.locator('table tbody tr').allInnerTexts();
  assert.ok(kinds.length > 0);
  assert.ok(
    kinds.every((row) => !row.includes('Entrada')),
    kinds.join('\n'),
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test('al cambiar de sección mientras carga un producto, no aparece el detalle en la otra sección', async () => {
  const { page, context, errors } = await open('caja', 'caja12345');
  await page.route('**/api/products/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const slow = page.waitForResponse((r) => r.url().includes(`/api/products/${productId}`));
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  await slow;
  await page.waitForTimeout(200);
  assert.equal(await page.getByRole('heading', { name: LONG_NAME }).count(), 0);
  assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('en el celular, tocar la sección en la que ya se está cierra el menú', async () => {
  const { page, context, errors } = await open('caja', 'caja12345', { width: 390, height: 844 });
  await page.locator('.menu-button').click();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  await nav.getByRole('link', { name: 'Inicio' }).click();
  await page.waitForFunction(() => !document.querySelector('.sidebar').classList.contains('is-open'));
  assert.equal(await page.locator('.menu-button').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(errors, []);
  await context.close();
});

test('en el celular, un nombre y un código largos no ensanchan la página ni se cortan en los formularios', async () => {
  const { page, context, errors } = await open('caja', 'caja12345', { width: 375, height: 812 });
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('heading', { name: LONG_NAME }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1, String(overflow));
  assert.deepEqual(errors, []);
  await context.close();
});

test('un error del servidor sobre el producto ya elegido se muestra con su texto', async () => {
  const deactivated = await cashier.post('/api/products', {
    branchId: data.b1,
    name: 'Producto que se desactiva',
    categoryId: data.categoryId,
    unit: 'unidad',
  });
  const { page, context, errors } = await open('caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/producto/${deactivated.data.id}`);
  await page.getByRole('heading', { name: 'Producto que se desactiva' }).waitFor();
  const product = (await cashier.get(`/api/products/${deactivated.data.id}?branchId=${data.b1}`)).data;
  await cashier.put(`/api/products/${deactivated.data.id}`, {
    branchId: data.b1,
    name: product.name,
    categoryId: data.categoryId,
    unit: 'unidad',
    active: false,
  });
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const dialog = page.getByRole('dialog', { name: 'Registrar entrada' });
  await dialog.getByLabel(/Cantidad/).fill('3');
  await dialog.getByRole('button', { name: 'Guardar entrada' }).click();
  await dialog.getByText('El producto está desactivado. Activarlo antes de moverlo.').waitFor();
  assert.equal(await dialog.getByText('Revisar los campos marcados.').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Sucursales se pagina como las demás listas y un estado inventado en la dirección vuelve a Todos', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  for (let i = 0; i < 11; i += 1) await superadmin.post('/api/branches', { name: `Sucursal extra ${String(i).padStart(2, '0')}` });
  const paged = await superadmin.get('/api/branches?pageSize=10&page=2');
  assert.equal(paged.data.pageSize, 10);
  assert.equal(paged.data.total, 13);
  assert.equal(paged.data.items.length, 3);

  const { page, context, errors } = await open('super', 'super12345');
  await page.goto(`${server.baseUrl}/#/admin/sucursales`);
  await page.getByRole('combobox', { name: 'Por página' }).waitFor();
  assert.match(await page.getByRole('combobox', { name: 'Por página' }).innerText(), /25/);

  await page.goto(`${server.baseUrl}/#/inventario?estado=inventado`);
  await page.getByRole('combobox', { name: 'Estado' }).waitFor();
  assert.match(await page.getByRole('combobox', { name: 'Estado' }).innerText(), /Todos/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Movimientos: al corregir Desde se aplica también el Hasta que antes se rechazó', async () => {
  const { page, context, errors } = await open('caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.locator('table tbody tr').first().waitFor();
  const from = page.getByRole('textbox', { name: 'Desde' });
  const to = page.getByRole('textbox', { name: 'Hasta' });
  await from.fill('2099-01-10');
  await from.press('Tab');
  await page.getByText('No hay movimientos con estos filtros.').waitFor();
  await to.fill('2099-01-01');
  await to.press('Tab');
  await page.getByText('La fecha Hasta tiene que ser igual o posterior a Desde.').waitFor();
  await from.fill('2000-01-01');
  await from.press('Tab');
  // El rango 2000-01-01 a 2099-01-01 incluye todos los movimientos.
  await page.locator('table tbody tr').first().waitFor();
  assert.equal(await page.getByText('La fecha Hasta tiene que ser igual o posterior a Desde.').count(), 0);
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('list:operations-filters')));
  assert.equal(saved.to, '2099-01-01');
  assert.deepEqual(errors, []);
  await context.close();
});

test('al descargar un CSV con la sesión vencida aparece la entrada con el aviso de sesión terminada', async () => {
  const { page, context, errors } = await open('caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.route('**/api/export/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.getByRole('button', { name: /Descargar movimientos/ }).click();
  await page.getByText('La sesión terminó. Iniciar sesión de nuevo.').waitFor();
  await page.getByLabel('Usuario').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('el botón Hoy del calendario usa la fecha nueva después de medianoche sin salir de la pantalla', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // 23:58 en Tegucigalpa (UTC-6).
  await page.clock.install({ time: new Date('2026-11-11T05:58:30Z') });
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main').waitFor();
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('textbox', { name: 'Desde' }).waitFor();
  await page.clock.fastForward('03:00');
  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  await page.getByRole('button', { name: 'Hoy' }).click();
  assert.equal(await page.getByRole('textbox', { name: 'Desde' }).inputValue(), '2026-11-11');
  assert.deepEqual(errors, []);
  await context.close();
});

test('un CSV que el servidor no logra preparar no culpa a la conexión, y al vencer la sesión no quedan avisos viejos', async () => {
  const { page, context, errors } = await open('caja', 'caja12345');
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.route('**/api/export/**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  await page.getByRole('button', { name: /Descargar movimientos/ }).click();
  await page.getByText('El servidor no pudo preparar el archivo. Volver a intentar en unos minutos.').waitFor();
  assert.equal(await page.getByText(/Revisar la conexión/).count(), 0);

  await page.unroute('**/api/export/**');
  await page.route('**/api/export/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.getByRole('button', { name: /Descargar movimientos/ }).click();
  // Movimientos también tiene un filtro Usuario; Contraseña solo está en la pantalla de entrada.
  await page.getByLabel('Contraseña').waitFor();
  assert.equal(await page.locator('.toast').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('cada sucursal tiene su catálogo: al cambiar de sucursal con un producto abierto se vuelve al inventario', async () => {
  const { page, context, errors } = await open('super', 'super12345');
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('heading', { name: LONG_NAME }).waitFor();
  await page.getByRole('combobox', { name: 'Sucursal' }).click();
  await page.getByRole('option', { name: 'Sucursal B' }).click();
  await page.getByRole('heading', { name: 'Inventario', level: 1 }).waitFor();
  assert.equal(new URL(page.url()).hash.split('?')[0], '#/inventario');
  assert.equal(await page.getByText(LONG_NAME).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('un usuario bloqueado en todos los equipos ve el aviso al entrar y el superadmin lo ve marcado en Usuarios', async () => {
  const anonymous = client(server.baseUrl);
  for (const ip of ['192.0.2.31', '192.0.2.32', '192.0.2.33']) {
    for (let i = 0; i < 6; i += 1) await anonymous.post('/api/auth/login', { username: 'caja', password: 'mala' }, { 'X-Real-IP': ip });
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText(/bloqueado en todos los equipos por intentos fallidos/).waitFor();
  await context.close();

  const { page: admin, context: adminContext, errors } = await open('super', 'super12345');
  await admin.goto(`${server.baseUrl}/#/admin/usuarios`);
  await admin.getByText('Bloqueado en todos los equipos').waitFor();
  const overflow = await admin.locator('.table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(overflow <= 1, String(overflow));
  // Cambiar la contraseña quita el bloqueo y la lista lo muestra sin recargar.
  const row = admin.getByRole('row', { name: /Cajero A/ });
  await row.getByRole('button', { name: 'Contraseña' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel(/Contraseña/).fill('caja12345');
  await dialog.getByRole('button', { name: 'Guardar contraseña' }).click();
  await admin.getByText('Bloqueado en todos los equipos').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await adminContext.close();
});
