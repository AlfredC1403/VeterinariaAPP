import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let data;
let productId;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  await superadmin.post('/api/branches', { name: 'Sucursal C' });
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const created = await cashier.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Ivermectina 1%',
    code: 'IVM-1',
    categoryId: data.categoryId,
    unit: 'frasco',
    tracksExpiry: true,
    salePrice: '250',
    cost: '180.50',
  });
  productId = created.data.id;
  await cashier.post('/api/operations/entry', {
    id: newId(),
    branchId: data.b1,
    productId,
    quantity: '4',
    reason: 'Compra',
    lotCode: 'L-1',
    expiresOn: '2027-06-15',
  });
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function open(username, password, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main h1').first().waitFor();
  return { page, context, errors };
}

async function chooseBranch(page, name) {
  await page.getByRole('combobox', { name: 'Sucursal' }).click();
  await page.getByRole('option', { name }).click();
}

// El título y los botones del modal se ven completos sin desplazar la página.
async function assertModalFits(page, label) {
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const box = await page.evaluate(() => {
    const modal = document.querySelector('.modal');
    const head = modal.querySelector('.modal-head').getBoundingClientRect();
    const foot = modal.querySelector('.modal-foot').getBoundingClientRect();
    return { top: head.top, bottom: foot.bottom, height: window.innerHeight, scrolled: document.scrollingElement.scrollTop };
  });
  assert.ok(box.top >= 0 && box.bottom <= box.height, `${label}: el modal se sale de la pantalla (${JSON.stringify(box)})`);
}

async function closeModal(page) {
  await page.keyboard.press('Escape');
  const discard = page.getByRole('button', { name: 'Descartar cambios' });
  if (await discard.isVisible()) await discard.click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
}

// Una laptop con la escala de Windows al 125 % deja unos 1366 × 600 px para la página; el teléfono, 390 × 640.
for (const viewport of [
  { width: 1366, height: 600 },
  { width: 390, height: 640 },
]) {
  test(`a ${viewport.width} × ${viewport.height} px los modales caben en la pantalla`, async () => {
    const { page, context, errors } = await open('super', 'super12345', viewport);
    await chooseBranch(page, 'Sucursal A');

    await page.goto(`${server.baseUrl}/#/inventario`);
    await page.getByRole('button', { name: 'Nuevo producto' }).click();
    await assertModalFits(page, 'Nuevo producto');
    // El último campo se alcanza desplazando solo el contenido, y Crear producto sigue a la vista.
    const last = page.getByRole('dialog').getByRole('checkbox', { name: 'Tiene fecha de vencimiento' });
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await assertModalFits(page, 'Nuevo producto desplazado');
    assert.ok(await page.getByRole('button', { name: 'Crear producto' }).isVisible());
    await closeModal(page);

    await page.goto(`${server.baseUrl}/#/producto/${productId}`);
    for (const button of ['Editar producto', 'Registrar salida', 'Registrar entrada', 'Copiar a otras sucursales', 'Corregir lote L-1']) {
      await page.getByRole('button', { name: button }).click();
      await assertModalFits(page, button);
      await closeModal(page);
    }

    await page.goto(`${server.baseUrl}/#/admin/usuarios`);
    await page.getByRole('button', { name: 'Nuevo usuario' }).click();
    await assertModalFits(page, 'Nuevo usuario');
    await closeModal(page);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('el administrador crea un producto en varias sucursales con la cantidad de cada una', async () => {
  const { page, context, errors } = await open('dueno', 'dueno12345', { width: 1366, height: 600 });
  await chooseBranch(page, 'Sucursal A');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  // Las tres vienen marcadas.
  for (const name of ['Sucursal A', 'Sucursal B', 'Sucursal C']) {
    assert.equal(await dialog.getByRole('checkbox', { name }).getAttribute('aria-checked'), 'true');
  }
  await dialog.getByLabel('Nombre del producto').fill('Dectomax 500ml');
  await dialog.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option').first().click();
  await dialog.getByLabel('Precio de venta').fill('3360');
  await dialog.getByLabel('Cantidad en Sucursal A').fill('5');
  await dialog.getByLabel('Cantidad en Sucursal B').fill('2.5');
  await dialog.getByRole('checkbox', { name: 'Sucursal C' }).click();
  assert.equal(await dialog.getByLabel('Cantidad en Sucursal C').isDisabled(), true);
  await dialog.getByRole('button', { name: 'Crear producto' }).click();
  // Sin "Se vende por fracción", 2.5 no se acepta y el error queda en la fila de Sucursal B.
  await dialog.getByText('Este producto se maneja por unidad: la cantidad tiene que ser entera.').waitFor();
  await dialog.getByLabel('Cantidad en Sucursal B').fill('2');
  await dialog.getByRole('button', { name: 'Crear producto' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByText('Producto creado en Sucursal A y Sucursal B: Dectomax 500ml.').waitFor();
  await page.getByRole('heading', { name: 'Dectomax 500ml' }).waitFor();

  const rows = (
    await db.pool.query(
      `SELECT b.name AS branch, coalesce(sum(m.quantity), 0)::text AS stock, max(pp.sale_price_cents) AS price
         FROM products p JOIN branches b ON b.id = p.branch_id
         LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.branch_id = p.branch_id
         LEFT JOIN batches x ON x.product_id = p.id LEFT JOIN movements m ON m.batch_id = x.id
        WHERE p.name = 'Dectomax 500ml' GROUP BY b.name ORDER BY b.name`,
    )
  ).rows;
  assert.deepEqual(rows, [
    { branch: 'Sucursal A', stock: '5.000', price: '336000' },
    { branch: 'Sucursal B', stock: '2.000', price: '336000' },
  ]);

  // Copiar a la que faltó: Sucursal B ya lo tiene y no se ofrece.
  await page.getByRole('button', { name: 'Copiar a otras sucursales' }).click();
  const copy = page.getByRole('dialog', { name: 'Copiar a otras sucursales: Dectomax 500ml' });
  await copy.getByText('Ya lo tiene.').waitFor();
  assert.equal(await copy.getByRole('checkbox', { name: 'Sucursal B' }).count(), 0);
  await copy.getByLabel('Cantidad en Sucursal C').fill('3');
  await copy.getByRole('button', { name: 'Copiar producto' }).click();
  await copy.waitFor({ state: 'detached' });
  await page.getByText('Producto copiado en Sucursal C: Dectomax 500ml. Para verlo, cambiar la sucursal de arriba.').waitFor();
  // Ya está en todas: el botón deja de aparecer.
  await page.getByRole('button', { name: 'Registrar entrada' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Copiar a otras sucursales' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el cajero no ve las sucursales al crear un producto ni el botón de copiar', async () => {
  const { page, context, errors } = await open('caja', 'caja12345', { width: 1280, height: 800 });
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  await dialog.getByLabel('Cantidad', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('Sucursales donde se crea').count(), 0);
  await closeModal(page);
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Copiar a otras sucursales' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('sucursales al crear: sin marca la cantidad se ve desactivada, y el aviso de ninguna marcada se ve y se borra', async () => {
  const { page, context, errors } = await open('dueno', 'dueno12345', { width: 390, height: 640 });
  await chooseBranch(page, 'Sucursal A');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  await dialog.getByText('Cantidad inicial', { exact: true }).waitFor();
  await dialog.getByRole('checkbox', { name: 'Sucursal C' }).click();
  const background = (label) => dialog.getByLabel(label).evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(await background('Cantidad en Sucursal C'), await background('Cantidad en Sucursal A'));

  await dialog.getByLabel('Nombre del producto').fill('Sin sucursal');
  await dialog.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option').first().click();
  await dialog.getByLabel('Precio de venta').fill('10');
  for (const name of ['Sucursal A', 'Sucursal B']) await dialog.getByRole('checkbox', { name }).click();
  await dialog.getByRole('button', { name: 'Crear producto' }).click();
  const message = dialog.getByText('Seleccionar al menos una sucursal.');
  await message.waitFor();
  const inView = await message.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const body = el.closest('.modal-body').getBoundingClientRect();
    return box.top >= body.top && box.bottom <= body.bottom;
  });
  assert.ok(inView, 'el aviso queda fuera de la vista');
  await dialog.getByRole('checkbox', { name: 'Sucursal B' }).click();
  assert.equal(await message.count(), 0);
  await closeModal(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('un desplegable abierto no queda cortado al desplazar el formulario con la rueda', async () => {
  const { page, context, errors } = await open('dueno', 'dueno12345', { width: 1366, height: 600 });
  await chooseBranch(page, 'Sucursal A');
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nuevo producto' });
  await dialog.getByRole('combobox', { name: 'Unidad de medida' }).click();
  await page.locator('.select-popup:not([hidden])').waitFor();
  const body = await dialog.locator('.modal-body').boundingBox();
  await page.mouse.move(body.x + body.width / 2, body.y + body.height - 20);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(300);
  const clipped = await page.evaluate(() => {
    const popup = document.querySelector('.select-popup:not([hidden])');
    if (!popup) return false;
    const box = popup.getBoundingClientRect();
    const area = popup.closest('.modal-body').getBoundingClientRect();
    return box.top < area.top || box.bottom > area.bottom;
  });
  assert.equal(clipped, false);
  await closeModal(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('copiar: el detalle carga aunque fallen las sucursales, y un producto desactivado no ofrece copiar', async () => {
  const owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  const inactiveId = newId();
  const body = { name: 'Producto retirado', categoryId: data.categoryId, unit: 'unidad', salePrice: '10' };
  await owner.post('/api/products', { ...body, branches: [{ branchId: data.b1, id: inactiveId }] });
  await owner.put(`/api/products/${inactiveId}`, { ...body, branchId: data.b1, active: false });

  const { page, context, errors } = await open('dueno', 'dueno12345', { width: 1366, height: 600 });
  await chooseBranch(page, 'Sucursal A');
  await page.goto(`${server.baseUrl}/#/producto/${inactiveId}`);
  await page.getByRole('button', { name: 'Editar producto' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Copiar a otras sucursales' }).count(), 0);

  await page.route('**/copy-targets*', (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('heading', { name: 'Ivermectina 1%' }).waitFor();
  await page.getByRole('button', { name: 'Editar producto' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Copiar a otras sucursales' }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el modal de copiar es grande con más de 5 sucursales de destino', async () => {
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  for (const name of ['Sucursal D', 'Sucursal E', 'Sucursal F', 'Sucursal G', 'Sucursal H'])
    await superadmin.post('/api/branches', { name });
  const owner = client(server.baseUrl);
  await owner.login('dueno', 'dueno12345');
  const id = newId();
  await owner.post('/api/products', {
    name: 'Producto para copiar',
    categoryId: data.categoryId,
    unit: 'unidad',
    salePrice: '10',
    branches: [{ branchId: data.b1, id }],
  });
  const { page, context, errors } = await open('dueno', 'dueno12345', { width: 1366, height: 600 });
  await chooseBranch(page, 'Sucursal A');
  await page.goto(`${server.baseUrl}/#/producto/${id}`);
  await page.getByRole('button', { name: 'Copiar a otras sucursales' }).click();
  await assertModalFits(page, 'Copiar a 7 sucursales');
  assert.equal(await page.locator('.modal').evaluate((el) => el.classList.contains('modal-lg')), true);
  await closeModal(page);
  assert.deepEqual(errors, []);
  await context.close();
});
