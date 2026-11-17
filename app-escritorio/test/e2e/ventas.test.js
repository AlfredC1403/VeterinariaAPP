import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { launchTemp, waitForScreen } from './helpers.js';

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

function stockOf(dataDir, itemId) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db
      .prepare('SELECT coalesce(sum(m.qty_milli), 0) FROM inventory_movements m JOIN lots l ON l.id = m.lot_id WHERE l.item_id = ?')
      .pluck()
      .get(itemId);
  } finally {
    db.close();
  }
}

const sell = (page, lines, payments) =>
  api(page, 'sales.create', { id: crypto.randomUUID(), lines, totalDiscount: null, payments, cashReceivedCents: null });

test('Ventas registradas: lista del día, detalle, devolución parcial, anulación y Vendido hoy en Inicio', async (t) => {
  const { page, dataDir } = await launchTemp(t);
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const meloxicam = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 150,
    priceCents: 300,
  });
  await api(page, 'services.create', { code: 'SRV-001', name: 'Consulta general', priceCents: 25000 });
  const consulta = (await api(page, 'sales.search', { search: 'SRV-001' })).rows[0];
  await api(page, 'inventory.entry', {
    id: crypto.randomUUID(),
    itemId: meloxicam.id,
    quantityMilli: 20000,
    unitCostCents: 150,
    expiresOn: null,
  });

  // P-000001: 3 pastillas con descuento de L 0.10 y una consulta. P-000002: 2 pastillas.
  await api(page, 'sales.create', {
    id: crypto.randomUUID(),
    lines: [
      { itemId: meloxicam.id, saleUnitId: null, quantityMilli: 3000, priceCents: 300, discount: { kind: 'amount', value: 10 } },
      { itemId: consulta.id, saleUnitId: null, quantityMilli: 1000, priceCents: 25000, discount: null },
    ],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 25890 }],
    cashReceivedCents: 30000,
  });
  await sell(
    page,
    [{ itemId: meloxicam.id, saleUnitId: null, quantityMilli: 2000, priceCents: 300, discount: null }],
    [{ method: 'card', amountCents: 600 }],
  );
  assert.equal(stockOf(dataDir, meloxicam.id), 15000);

  // Inicio ya estaba abierto al entrar: se vuelve a abrir para que pida lo vendido.
  await page.getByRole('link', { name: 'Inventario', exact: true }).click();
  await page.getByRole('link', { name: 'Inicio' }).click();
  const tile = page.locator('.stat-tile', { hasText: 'Vendido hoy' });
  await tile.getByText('2 ventas.', { exact: false }).waitFor();
  assert.match(await tile.textContent(), /L\s*264\.90/);

  await tile.click();
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.getByText('2 ventas el', { exact: false }).waitFor();
  assert.deepEqual(await page.locator('tbody tr td:first-child').allTextContents(), ['P-000002', 'P-000001']);
  await page.getByLabel('Buscar por número').fill('1');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);

  // Detalle: devolver 1 de las 3 pastillas. Lo cobrado por ellas fue 8.90, así que se devuelven 2.97.
  await page.getByRole('link', { name: 'P-000001' }).click();
  await page.getByRole('heading', { name: 'Venta P-000001' }).waitFor();
  await page.getByText('Efectivo recibido').waitFor();
  await page.getByRole('button', { name: 'Registrar devolución' }).click();
  const returnForm = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
  await returnForm.getByRole('button', { name: 'Registrar devolución' }).click();
  await returnForm.getByText('Escribir la cantidad de al menos un producto.').waitFor();
  const qty = returnForm.getByRole('textbox', { name: 'Cantidad a devolver de Meloxicam 15 mg' });
  // Los avisos salen al escribir, sin pulsar Registrar (RD-22), y el aviso de "al menos un producto" se va.
  await qty.fill('4');
  await returnForm.getByText('Se pueden devolver hasta 3 pastillas.').waitFor();
  assert.equal(await returnForm.getByText('Escribir la cantidad de al menos un producto.').count(), 0);
  await qty.fill('0.5');
  await returnForm.getByText('Este producto se maneja por unidad: la cantidad tiene que ser entera.').waitFor();
  await qty.fill('1');
  await returnForm.getByText('Este producto se maneja por unidad', { exact: false }).waitFor({ state: 'detached' });
  await returnForm.locator('.checkout-total', { hasText: 'L 2.97' }).waitFor();
  await returnForm.getByLabel('Motivo de la devolución').fill('Venía dañada una pastilla');
  await returnForm.getByRole('button', { name: 'Registrar devolución' }).click();
  await page.locator('.toast', { hasText: 'Devolución registrada en la venta P-000001.' }).waitFor();
  await page.getByText('Venía dañada una pastilla', { exact: false }).waitFor();
  assert.equal(stockOf(dataDir, meloxicam.id), 16000);
  // Con devolución ya no se anula.
  assert.equal(await page.getByRole('button', { name: 'Anular venta' }).count(), 0);

  // La lista conserva la búsqueda al volver.
  await page.getByRole('link', { name: 'Volver a Ventas registradas' }).click();
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  assert.equal(await page.getByLabel('Buscar por número').inputValue(), '1');
  await page.locator('tbody tr', { hasText: 'Con devolución' }).waitFor();

  // Anular P-000002 devuelve sus 2 pastillas y la saca de lo vendido.
  await page.getByLabel('Buscar por número').fill('P-000002');
  await page.getByRole('link', { name: 'P-000002' }).click();
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await page.getByRole('button', { name: 'Anular venta' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular la venta P-000002' });
  // Anular pide confirmar antes de revisar el motivo.
  await voidForm.getByRole('button', { name: 'Anular venta' }).last().click();
  await voidForm.getByText('Esta acción no se puede deshacer.').waitFor();
  await voidForm.getByRole('button', { name: 'Anular venta' }).first().click();
  await voidForm.getByText('Escribir el motivo de la anulación.').waitFor();
  await voidForm.getByLabel('Motivo de la anulación').fill('Se cobró dos veces');
  await voidForm.getByRole('button', { name: 'Anular venta' }).last().click();
  await voidForm.getByText('Esta acción no se puede deshacer.').waitFor();
  await voidForm.getByRole('button', { name: 'Anular venta' }).first().click();
  await page.locator('.toast', { hasText: 'Venta P-000002 anulada.' }).waitFor();
  await page.getByRole('heading', { name: 'Venta anulada' }).waitFor();
  assert.equal(stockOf(dataDir, meloxicam.id), 18000);

  await page.getByRole('link', { name: 'Inicio' }).click();
  // 258.90 de P-000001 menos 2.97 devueltos.
  await page.locator('.stat-tile', { hasText: '1 venta.' }).waitFor();
  assert.match(await page.locator('.stat-tile').textContent(), /L\s*255\.93/);
});

const setSize = (app, width, height) =>
  app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);

test('Devoluciones con decimales, dos de la misma línea, venta que cambió en otra sesión y tablas a 1024x640', async (t) => {
  const { app, page } = await launchTemp(t);
  const category = await api(page, 'categories.create', { name: 'Alimentos' });
  const unit = await api(page, 'units.create', { name: 'libra' });
  const feed = await api(page, 'products.create', {
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 800,
    priceCents: 1050,
  });
  await api(page, 'inventory.entry', {
    id: crypto.randomUUID(),
    itemId: feed.id,
    quantityMilli: 10000,
    unitCostCents: 800,
    expiresOn: null,
  });
  const line = (quantityMilli) => ({ itemId: feed.id, saleUnitId: null, quantityMilli, priceCents: 1050, discount: null });
  // P-000001: 2.5 libras por L 26.25. P-000002: 1 libra por L 10.50.
  const first = (await sell(page, [line(2500)], [{ method: 'cash', amountCents: 2625 }])).sale;
  const second = (await sell(page, [line(1000)], [{ method: 'cash', amountCents: 1050 }])).sale;

  await setSize(app, 1024, 640);
  const returnHalf = async (expected) => {
    await page.getByRole('button', { name: 'Registrar devolución' }).click();
    const form = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
    const qty = form.getByRole('textbox', { name: 'Cantidad a devolver de Concentrado para cerdo' });
    await qty.fill('1.2505');
    await form.getByText('La cantidad lleva como máximo 3 decimales, por ejemplo 2.125.').waitFor();
    await qty.fill('1.25');
    await form.locator('.checkout-total', { hasText: expected }).waitFor();
    await form.getByLabel('Motivo de la devolución').fill('Saco mojado');
    await form.getByRole('button', { name: 'Registrar devolución' }).click();
    await page.locator('.toast', { hasText: 'Devolución registrada en la venta P-000001.' }).last().waitFor();
  };
  await page.evaluate((id) => (location.hash = `#/ventas/${id}`), first.id);
  await page.getByRole('heading', { name: 'Venta P-000001' }).waitFor();
  // La mitad de L 26.25 es 13.125: la primera devolución sube a 13.13 y la segunda devuelve 13.12, en total lo cobrado.
  await returnHalf('L 13.13');
  await page.getByText('Devuelto 1.25 libras').waitFor();
  await returnHalf('L 13.12');
  await page.getByText('Devuelto 2.5 libras').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Registrar devolución' }).count(), 0);
  assert.equal((await api(page, 'sales.get', { id: first.id })).refundedCents, 2625);
  // Lo devuelto y el importe se leen sin desplazar la tabla de lado.
  const fits = () =>
    page
      .locator('.table-wrap')
      .first()
      .evaluate((el) => el.scrollWidth <= el.clientWidth);
  assert.equal(await fits(), true);

  // Otra sesión anula P-000002 mientras su detalle está abierto: la ventana se cierra y la venta se ve anulada.
  await page.evaluate((id) => (location.hash = `#/ventas/${id}`), second.id);
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await api(page, 'sales.void', { id: crypto.randomUUID(), saleId: second.id, reason: 'Se cobró dos veces' });
  await page.getByRole('button', { name: 'Anular venta' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular la venta P-000002' });
  await voidForm.getByLabel('Motivo de la anulación').fill('Error');
  await voidForm.getByRole('button', { name: 'Anular venta' }).last().click();
  await voidForm.getByRole('button', { name: 'Anular venta' }).first().click();
  await voidForm.waitFor({ state: 'detached' });
  await page.locator('.toast', { hasText: 'No se guardó nada: la venta P-000002 cambió en otra sesión.' }).waitFor();
  await page.getByRole('heading', { name: 'Venta anulada' }).waitFor();

  await page.getByRole('link', { name: 'Volver a Ventas registradas' }).click();
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.locator('tbody tr', { hasText: 'Devuelto -L 26.25' }).waitFor();
  assert.equal(await fits(), true);
});
