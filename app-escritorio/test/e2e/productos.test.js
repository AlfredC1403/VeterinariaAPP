import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, fakeApiResponses, launchApp, tempDataDir, waitForHash, waitForScreen } from './helpers.js';

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

async function chooseOption(page, dialog, label, option) {
  await dialog.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

// Al guardar se dibuja de nuevo la pantalla: el foco vuelve al botón que se usó y no se pierde en la página.
const waitForFocus = (page, name) =>
  page.waitForFunction((n) => (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent) === n, name, {
    timeout: 5000,
  });

test('el cajero crea un producto, le agrega un saco con su precio, cambia el precio y lo desactiva', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await page.getByRole('link', { name: 'Productos', exact: true }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    await page.getByText('Todavía no hay productos.').waitFor();

    // Sin categorías ni unidades, Nuevo producto dice dónde agregarlas.
    await page.getByRole('button', { name: 'Nuevo producto' }).first().click();
    const missing = page.getByRole('dialog', { name: 'Faltan categorías o unidades' });
    await missing.getByText('Agregarlas en Categorías y unidades').waitFor();
    await missing.getByRole('button', { name: 'Cerrar' }).click();

    for (const name of ['Medicinas', 'Alimento']) await api(page, 'categories.create', { name });
    for (const name of ['libra', 'pastilla']) await api(page, 'units.create', { name });

    await page.getByRole('button', { name: 'Nuevo producto' }).first().click();
    const form = page.getByRole('dialog', { name: 'Nuevo producto' });
    assert.equal(await form.evaluate((el) => el.classList.contains('modal-lg')), true);
    await form.getByRole('button', { name: 'Crear producto' }).click();
    for (const message of [
      'Ingresar el código.',
      'Ingresar el nombre.',
      'Seleccionar la categoría.',
      'Seleccionar la unidad.',
      'Ingresar el costo. Puede ser 0.',
      'Ingresar el precio.',
    ]) {
      await form.locator('.field-error', { hasText: message }).waitFor();
    }
    await form.getByLabel('Código').fill('ALI-001');
    await form.getByLabel('Nombre', { exact: true }).fill('Concentrado para cerdo');
    await chooseOption(page, form, 'Categoría', 'Alimento');
    await chooseOption(page, form, 'Unidad', 'libra');
    await form.getByLabel('Costo por unidad (L)').fill('8.50');
    await form.getByLabel('Precio de venta por unidad (L)').fill('0');
    await form.getByRole('checkbox', { name: /Se vende con fracción/ }).press('Space');
    await form.getByRole('checkbox', { name: 'Lleva fecha de vencimiento' }).click();
    await form.getByRole('button', { name: 'Crear producto' }).click();
    await form.locator('.field-error', { hasText: 'El precio tiene que ser mayor que 0.' }).waitFor();
    await form.getByLabel('Precio de venta por unidad (L)').fill('11');
    await form.getByLabel('Precio de venta por unidad (L)').press('Enter');

    // Al crearlo se abre su página, donde se agregan las unidades de venta.
    await page.locator('.toast', { hasText: 'Producto creado.' }).waitFor();
    await page.waitForFunction(() => /^#\/productos\/\d+$/.test(location.hash));
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Concentrado para cerdo');
    const facts = (await page.locator('dl.facts').textContent()).replace(/\s+/g, ' ');
    assert.match(facts, /CódigoALI-001/);
    assert.match(facts, /Se vende con fracciónSí/);
    assert.match(facts, /Lleva vencimientoNo/);
    assert.match(facts, /Costo por unidadL 8.50 por libra/);

    await page.getByRole('button', { name: 'Agregar unidad de venta' }).click();
    const unitForm = page.getByRole('dialog', { name: 'Agregar unidad de venta' });
    await unitForm.getByLabel('Nombre').fill('libra');
    await unitForm.getByLabel('Equivale a, en libras').fill('100');
    await unitForm.getByLabel('Precio (L)').fill('950');
    await unitForm.getByRole('button', { name: 'Agregar' }).click();
    await unitForm.locator('.field-error', { hasText: 'libra ya es la unidad del producto' }).waitFor();
    await unitForm.getByLabel('Nombre').fill('Saco de 100 libras');
    // 1 libra ya se vende con el precio del producto.
    await unitForm.getByLabel('Equivale a, en libras').fill('1');
    await unitForm.getByRole('button', { name: 'Agregar' }).click();
    await unitForm.locator('.field-error', { hasText: 'Para vender 1 libra se usa el precio del producto' }).waitFor();
    await unitForm.getByLabel('Equivale a, en libras').fill('100.5');
    await unitForm.getByRole('button', { name: 'Agregar' }).click();
    await page.locator('.toast', { hasText: 'Unidad de venta agregada.' }).waitFor();
    await waitForFocus(page, 'Agregar unidad de venta');
    const prices = page.locator('section', { has: page.getByRole('heading', { name: 'Precio en esta sucursal' }) });
    await prices.locator('tbody tr', { hasText: 'Saco de 100 libras' }).waitFor();
    assert.match(await prices.locator('tbody tr').nth(1).textContent(), /100.5 libras.*L 950.00/);

    await prices.getByRole('button', { name: 'Cambiar: Saco de 100 libras' }).click();
    const editUnit = page.getByRole('dialog', { name: 'Cambiar unidad de venta' });
    assert.equal(await editUnit.getByLabel('Equivale a, en libras').inputValue(), '100.5');
    await editUnit.getByLabel('Equivale a, en libras').fill('100');
    await editUnit.getByLabel('Precio (L)').fill('980');
    await editUnit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Unidad de venta guardada.' }).waitFor();
    await waitForFocus(page, 'Cambiar: Saco de 100 libras');

    // Desactivar y activar el saco: el foco queda en el botón de la misma fila.
    await prices.getByRole('button', { name: 'Desactivar: Saco de 100 libras' }).click();
    await page.getByRole('dialog', { name: 'Desactivar unidad de venta' }).getByRole('button', { name: 'Desactivar' }).click();
    await waitForFocus(page, 'Activar: Saco de 100 libras');
    await page.keyboard.press('Enter');
    await waitForFocus(page, 'Desactivar: Saco de 100 libras');

    // Cambiar el precio por libra desde Cambiar datos; el formulario abre con los valores guardados.
    await page.getByRole('button', { name: 'Cambiar datos' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar datos del producto' });
    assert.equal(await edit.getByLabel('Costo por unidad (L)').inputValue(), '8.50');
    // Con unidades de venta, la unidad no se cambia: el saco equivale a 100 libras, no a 100 pastillas.
    await edit.getByText('No se puede cambiar: el producto ya tiene unidades de venta.').waitFor();
    await chooseOption(page, edit, 'Unidad', 'pastilla');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await edit
      .locator('.field-error', {
        hasText: 'Este producto ya tiene unidades de venta, que equivalen a libras. La unidad no se puede cambiar',
      })
      .waitFor();
    await chooseOption(page, edit, 'Unidad', 'libra');
    await edit.getByLabel('Precio de venta por unidad (L)').fill('11.50');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Datos guardados.' }).waitFor();
    await waitForFocus(page, 'Cambiar datos');
    await prices.locator('tbody tr', { hasText: 'L 11.50' }).waitFor();

    // Volver a la lista: el precio por libra y por saco en una sola celda.
    await page.getByRole('link', { name: 'Volver a Productos' }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    const row = page.locator('tbody tr', { hasText: 'ALI-001' });
    assert.match(await row.textContent(), /L 11.50 por libra · L 980.00 por saco de 100 libras/);

    // La búsqueda se conserva al ir al detalle y volver (RD-19).
    await api(page, 'products.create', {
      code: 'MED-014',
      name: 'Meloxicam 15 mg',
      categoryId: 1,
      unitId: 2,
      allowsFraction: false,
      tracksExpiry: true,
      costCents: 1100,
      priceCents: 1800,
    });
    await page.getByLabel('Buscar por nombre o código').fill('meloxi');
    await page.locator('tbody tr', { hasText: 'MED-014' }).waitFor();
    await page.locator('tbody tr', { hasText: 'ALI-001' }).waitFor({ state: 'detached' });
    await page.getByRole('link', { name: 'Meloxicam 15 mg' }).click();
    await waitForHash(page, '#/productos/2');
    await page.getByRole('link', { name: 'Volver a Productos' }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), 'meloxi');
    await page.locator('tbody tr', { hasText: 'MED-014' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1);

    // Desactivar: confirma en rojo y el producto sale de la lista de activos.
    await page.getByRole('link', { name: 'Meloxicam 15 mg' }).click();
    await page.getByRole('button', { name: 'Desactivar producto' }).click();
    await page.getByRole('dialog', { name: 'Desactivar producto' }).getByRole('button', { name: 'Desactivar producto' }).click();
    await page.locator('.toast', { hasText: 'Producto desactivado.' }).waitFor();
    await page.getByRole('button', { name: 'Activar producto' }).waitFor();
    await waitForFocus(page, 'Activar producto');
    await page.getByRole('link', { name: 'Volver a Productos' }).click();
    await page.getByText('Ningún producto coincide').waitFor();
    // Quitar filtros deja el foco en la búsqueda, no en la página.
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr', { hasText: 'ALI-001' }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Buscar por nombre o código');

    const actions = auditLog(dataDir)
      .map((r) => r.action)
      .filter((a) => a.startsWith('product_') || a.startsWith('sale_unit_'));
    assert.deepEqual(actions, [
      'product_created',
      'sale_unit_created',
      'sale_unit_updated',
      'sale_unit_deactivated',
      'sale_unit_activated',
      'product_updated',
      'product_created',
      'product_deactivated',
    ]);
    assert.deepEqual(errorLog(dataDir), []);

    await page.keyboard.press('F1');
    await waitForScreen(page, '#/ayuda/productos', 'Ayuda: Productos');
  } finally {
    await app.close();
  }
});

async function seedProducts(page, count) {
  for (const name of ['Medicinas', 'Alimento']) await api(page, 'categories.create', { name });
  await api(page, 'units.create', { name: 'libra' });
  for (let i = 1; i <= count; i += 1) {
    const n = String(i).padStart(2, '0');
    await api(page, 'products.create', {
      code: `ALI-${n}`,
      name: `Alimento ${n}`,
      categoryId: 2,
      unitId: 1,
      allowsFraction: true,
      tracksExpiry: false,
      costCents: 100,
      priceCents: 200,
    });
  }
  await api(page, 'products.create', {
    code: 'MED-01',
    name: 'Meloxicam',
    categoryId: 1,
    unitId: 1,
    allowsFraction: false,
    tracksExpiry: true,
    costCents: 100,
    priceCents: 200,
  });
}

test('al volver del detalle, la lista conserva la categoría y la página; el filtro se lee entero (RD-19)', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await seedProducts(page, 30);
    await page.getByRole('link', { name: 'Productos', exact: true }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    const category = page.getByRole('combobox', { name: 'Categoría' });
    await page.locator('tbody tr').nth(24).waitFor();

    // "Todas las categorías" cabe sin recortarse con la ventana mínima. El filtro tiene ancho fijo, así que no
    // hace falta probar otro: la pantalla de la computadora de pruebas de Windows no admite una ventana más ancha.
    for (const width of [1024]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width);
      await page.waitForFunction((w) => innerWidth === w, width);
      const [scroll, client] = await category.locator('.select-value').evaluate((el) => [el.scrollWidth, el.clientWidth]);
      assert.ok(scroll <= client, `${width} px: ${scroll} > ${client}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width} px`);
    }

    await category.click();
    await page.getByRole('option', { name: 'Alimento' }).click();
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await page.getByText('Página 2 de 2').waitFor();
    assert.deepEqual(await page.locator('tbody tr td:first-child').allTextContents(), ['ALI-26', 'ALI-27', 'ALI-28', 'ALI-29', 'ALI-30']);

    await page.getByRole('link', { name: 'Alimento 27' }).click();
    await waitForScreen(page, '#/productos/27', 'Alimento 27');
    await page.getByRole('link', { name: 'Volver a Productos' }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    await page.getByText('Página 2 de 2').waitFor();
    assert.equal(await category.textContent(), 'Alimento');
    assert.deepEqual(await page.locator('tbody tr td:first-child').allTextContents(), ['ALI-26', 'ALI-27', 'ALI-28', 'ALI-29', 'ALI-30']);
    assert.deepEqual(errorLog(dataDir), []);
  } finally {
    await app.close();
  }
});

test('la página del producto distingue un fallo al cargar de un producto que no existe, y tiene un tope de unidades de venta', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await seedProducts(page, 1);
    await fakeApiResponses(app, { 'products.get': { ok: false, code: null, message: 'No se pudo completar la acción.' } });
    await page.evaluate(() => (location.hash = '#/productos/1'));
    await page.getByText('No se pudo cargar la información.').waitFor();
    assert.equal(await page.getByText('Producto no encontrado').count(), 0);
    await fakeApiResponses(app, {});
    await page.getByRole('button', { name: 'Intentar de nuevo' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Alimento 01');

    await page.evaluate(() => (location.hash = '#/productos/999'));
    await waitForScreen(page, '#/productos/999', 'Producto no encontrado');
    await page.getByText('No se encontró el producto. Volver a la lista de productos.').waitFor();

    // Con 10 unidades de venta, contando las desactivadas, Agregar dice cómo seguir.
    for (let i = 2; i <= 11; i += 1) {
      await api(page, 'saleUnits.create', { itemId: 1, name: `Bolsa de ${i}`, factorMilli: i * 1000, priceCents: i * 300 });
    }
    await api(page, 'saleUnits.setActive', { id: 1, active: false });
    await page.evaluate(() => (location.hash = '#/productos/1'));
    await waitForScreen(page, '#/productos/1', 'Alimento 01');
    await page.getByRole('button', { name: 'Agregar unidad de venta' }).click();
    const full = page.getByRole('dialog', { name: 'No se pueden agregar más unidades de venta' });
    await full.getByText('El producto ya tiene 10 unidades de venta, que es el máximo. Cambiar una que ya no se use').waitFor();
    assert.equal(await full.evaluate((el) => el.classList.contains('modal-sm')), true);
    await full.getByRole('button', { name: 'Cerrar' }).click();
    assert.equal(await page.locator('tbody tr').count(), 11);
    assert.deepEqual(errorLog(dataDir), []);
  } finally {
    await app.close();
  }
});
