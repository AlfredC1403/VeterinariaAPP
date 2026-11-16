import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, tempDataDir, waitForHash, waitForScreen } from './helpers.js';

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
    await page.getByRole('link', { name: 'Productos' }).click();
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
