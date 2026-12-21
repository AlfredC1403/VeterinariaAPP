import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, apiCalls, fakeApiResponses, launchTemp, readDb, signIn, signOut, waitForScreen } from './helpers.js';
import { fitWindow } from './recorrido.js';

async function catalog(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const pastilla = await api(page, 'units.create', { name: 'pastilla' });
  const libra = await api(page, 'units.create', { name: 'libra' });
  const meloxicam = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: pastilla.id,
    allowsFraction: false,
    tracksExpiry: true,
    costCents: 150,
    priceCents: 300,
  });
  const concentrado = await api(page, 'products.create', {
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: category.id,
    unitId: libra.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 800,
    priceCents: 950,
  });
  await api(page, 'saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 });
  await api(page, 'services.create', { code: 'SRV-001', name: 'Consulta general', priceCents: 25000 });
  await api(page, 'inventory.entry', {
    id: crypto.randomUUID(),
    itemId: meloxicam.id,
    quantityMilli: 30000,
    unitCostCents: 150,
    expiresOn: '2099-01-01',
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: concentrado.id, quantityMilli: 300000, unitCostCents: 800 });
  return { meloxicam, concentrado };
}

async function addByKeyboard(page, text) {
  await page.keyboard.press('F2');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const stockOf = (dataDir, itemId) =>
  readDb(
    dataDir,
    'SELECT coalesce(sum(m.qty_milli), 0) AS total FROM inventory_movements m JOIN lots l ON l.id = m.lot_id WHERE l.item_id = ?',
    itemId,
  )[0].total;

test('Vender sin el mouse: producto, saco y servicio con precio cambiado, descuento al total y pago mixto con cambio', async (t) => {
  const { app, page: main, dataDir } = await launchTemp(t);
  const { meloxicam, concentrado } = await catalog(main);
  // Vende el cajero.
  await signOut(main, 'Administrador');
  await signIn(main, 'cajero');

  await main.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(main, '#/vender', 'Vender');
  // El cursor ya está en la búsqueda: se escribe sin hacer clic.
  await main.keyboard.type('melo');
  await main.locator('.search-option', { hasText: 'hay 30 pastillas' }).waitFor();
  await main.keyboard.press('Enter');
  await main.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  // Agregarlo otra vez suma 1.
  await addByKeyboard(main, 'MED-001');
  await main.waitForFunction(() => document.querySelector('[aria-label="Cantidad de Meloxicam 15 mg"]')?.value === '2');

  await addByKeyboard(main, 'ALI-001');
  await main.getByRole('combobox', { name: 'Unidad de Concentrado para cerdo' }).click();
  await main.getByRole('option', { name: /Saco de 100 libras/ }).click();
  await main.keyboard.press('F4');
  await main.keyboard.type('1.5');

  await addByKeyboard(main, 'consulta');
  const price = main.getByRole('textbox', { name: 'Precio de Consulta general' });
  await price.fill('200');
  // 2 × 3.00 + 1.5 × 950.00 + 200.00 = 1,631.00
  await main.locator('.sale-total', { hasText: 'L 1,631.00' }).waitFor();

  await main.keyboard.press('F6');
  const discount = main.getByRole('dialog', { name: 'Descuento al total' });
  await discount.getByLabel('Porcentaje').fill('3.33');
  await main.keyboard.press('Enter');
  // 3.33 % de 1,631.00 = 54.3123, que redondea a 54.31.
  await main.locator('.sale-total', { hasText: 'L 1,576.69' }).waitFor();

  await main.keyboard.press('F8');
  const checkout = main.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByText('L 1,576.69').first().waitFor();
  await main.keyboard.press('Alt+2');
  await main.keyboard.type('1000');
  // El efectivo toma lo que falta.
  await checkout
    .locator('.pay-row')
    .first()
    .getByRole('textbox', { name: 'Monto en efectivo (L)' })
    .evaluate((el) => el.value === '576.69' || Promise.reject(el.value));
  await main.keyboard.press('Alt+1');
  await main.keyboard.press('Tab');
  await main.keyboard.type('600');
  await checkout.locator('.sale-change', { hasText: 'L 23.31' }).waitFor();
  // Con el guardado retenido, el segundo Enter llega mientras procesa y no manda otra venta (RD-30).
  await fakeApiResponses(app, { 'sales.create': { hold: true } });
  await main.keyboard.press('Enter');
  await checkout.getByRole('button', { name: 'Guardando...' }).waitFor();
  await main.keyboard.press('Enter');
  await fakeApiResponses(app, {});
  const saved = main.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.locator('.checkout-total', { hasText: 'L 23.31' }).waitFor();
  // Dos Enter más, separados por 150 ms, no cierran la ventana del cambio antes de verla.
  await main.keyboard.press('Enter');
  await main.waitForTimeout(150);
  await main.keyboard.press('Enter');
  assert.equal(await saved.isVisible(), true);
  await main.waitForTimeout(800);
  await main.keyboard.press('Enter');
  await saved.waitFor({ state: 'detached' });
  await main.locator('.search-box input').evaluate((el) => document.activeElement === el || Promise.reject(new Error('sin foco')));
  await main.getByText('La venta está vacía.', { exact: false }).waitFor();

  const sales = readDb(
    dataDir,
    'SELECT code, total_cents AS total, cash_received_cents AS cash_received, change_cents AS change FROM sales',
  );
  assert.deepEqual(sales, [{ code: 'P-000001', total: 157669, cash_received: 60000, change: 2331 }]);
  assert.equal(await apiCalls(app, 'sales.create'), 1);
  const payments = readDb(dataDir, 'SELECT method, amount_cents AS amount FROM sale_payments ORDER BY method');
  assert.deepEqual(payments, [
    { method: 'cash', amount: 57669 },
    { method: 'transfer', amount: 100000 },
  ]);
  const service = readDb(
    dataDir,
    "SELECT unit_price_cents AS unit_price, suggested_price_cents AS suggested_price FROM sale_lines WHERE item_kind = 'service'",
  );
  assert.deepEqual(service, [{ unit_price: 20000, suggested_price: 25000 }]);
  assert.equal(stockOf(dataDir, meloxicam.id), 28000);
  assert.equal(stockOf(dataDir, concentrado.id), 150000);
});

test('Vender: sin existencia y lote vencido piden confirmar, lo desactivado no aparece y los pagos se revisan', async (t) => {
  const { app, page, dataDir } = await launchTemp(t);
  const { meloxicam } = await catalog(page);
  const gasa = await api(page, 'products.create', {
    code: 'CUR-001',
    name: 'Gasa estéril',
    categoryId: meloxicam.categoryId,
    unitId: meloxicam.unitId,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  });
  const viejo = await api(page, 'products.create', {
    code: 'OLD-001',
    name: 'Producto retirado',
    categoryId: meloxicam.categoryId,
    unitId: meloxicam.unitId,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  });
  await api(page, 'products.setActive', { id: viejo.id, active: false });

  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('retirado');
  await page.locator('.search-empty', { hasText: 'Nada coincide' }).waitFor();
  await page.keyboard.press('Escape');

  // Sin existencia: Cancelar no la agrega; Vender sin existencia sí, con el aviso debajo de la cantidad.
  await addByKeyboard(page, 'CUR-001');
  const noStock = page.getByRole('dialog', { name: 'Sin existencia registrada' });
  await noStock.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByText('La venta está vacía.', { exact: false }).waitFor();
  // Issue 62: un segundo Enter seguido no acepta el aviso; pasado un instante, Enter sí lo acepta.
  await addByKeyboard(page, 'CUR-001');
  await noStock.waitFor();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  assert.ok(await noStock.isVisible());
  await page.getByText('La venta está vacía.', { exact: false }).waitFor();
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await page.getByText('Hay 0 pastillas. Lo que falta se registra como venta sin existencia.').waitFor();

  // El lote vencido avisa y deja seguir. La respuesta de la búsqueda se simula: una entrada no acepta lotes vencidos.
  const found = await api(page, 'sales.search', { search: 'MED-001' });
  await fakeApiResponses(app, {
    'sales.search': { ok: true, value: { rows: [{ ...found.rows[0], expiredLot: { expiresOn: '2026-01-31', daysLeft: -10 } }] } },
  });
  await addByKeyboard(page, 'MED-001');
  const expired = page.getByRole('dialog', { name: 'Lote vencido' });
  await expired.getByText('venció el 2026-01-31').waitFor();
  await expired.getByRole('button', { name: 'Agregar de todas formas' }).click();
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await fakeApiResponses(app, {});

  // Una cantidad con decimales en un producto por unidad se marca junto al campo y no deja cobrar.
  const qty = page.getByRole('textbox', { name: 'Cantidad de Gasa estéril' });
  await qty.fill('1.5');
  await page.keyboard.press('F8');
  await page.getByText('Este producto se maneja por unidad: la cantidad tiene que ser entera.').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await qty.fill('2');
  // 2 × 2.00 + 1 × 3.00
  await page.locator('.sale-total', { hasText: 'L 7.00' }).waitFor();

  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  const cash = checkout.locator('.pay-row').first();
  await cash.getByRole('textbox', { name: 'Monto en efectivo (L)' }).fill('5');
  await checkout.getByText('Faltan L 2.00 para completar el total.').waitFor();
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await cash.getByText('Faltan L 2.00 para completar el total.').waitFor();
  await cash.getByRole('textbox', { name: 'Monto en efectivo (L)' }).fill('7');
  await cash.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('4');
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await cash.getByText('El efectivo recibido no alcanza: faltan L 3.00.').waitFor();
  await cash.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('');
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await page.getByRole('dialog', { name: 'Venta P-000001 guardada' }).waitFor();

  assert.equal(stockOf(dataDir, gasa.id), 0);
  const audit = readDb(dataDir, "SELECT action FROM audit_log WHERE action LIKE 'sale%' AND action <> 'sale_unit_created' ORDER BY id").map(
    (r) => r.action,
  );
  assert.deepEqual(audit, ['sale_without_stock']);
});

// Guarda el id de cada sales.create que llega a la capa de datos.
async function recordSaleIds(app) {
  await app.evaluate(({ ipcMain }) => {
    globalThis.saleIds = [];
    const original = ipcMain._invokeHandlers.get('api');
    ipcMain._invokeHandlers.set('api', (event, name, args) => {
      if (name === 'sales.create') globalThis.saleIds.push(args.id);
      return original(event, name, args);
    });
  });
  return () => app.evaluate(() => globalThis.saleIds);
}

const lineNames = (page) => page.locator('.sale-lines .cell-name').allTextContents();
const focused = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);

test('Vender: flechas y Enter, servicio mal escrito, Ctrl+Supr en la búsqueda y Vaciar venta con confirmación y otro id', async (t) => {
  const { app, page } = await launchTemp(t);
  await catalog(page);
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');

  // Con la flecha se marca el segundo resultado y Enter agrega ese, no el primero.
  await page.keyboard.type('co');
  await page.locator('.search-option', { hasText: 'Consulta general' }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Consulta general' }).waitFor();
  assert.deepEqual(await lineNames(page), ['Consulta general']);
  await addByKeyboard(page, 'MED-001');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();

  const qty = page.getByRole('textbox', { name: 'Cantidad de Consulta general' });
  await qty.fill('1.5');
  await page.keyboard.press('F8');
  await page.getByText('La cantidad de un servicio tiene que ser entera.').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await focused(page), 'Cantidad de Consulta general');
  await qty.fill('1');
  // Un precio de servicio vacío no cuenta en el total: solo queda el Meloxicam.
  const price = page.getByRole('textbox', { name: 'Precio de Consulta general' });
  await price.fill('');
  await page.keyboard.press('F8');
  await page.getByText('Ingresar el precio.').waitFor();
  await page.locator('.sale-summary .sale-total', { hasText: 'L 3.00' }).waitFor();
  await price.fill('200');
  await page.locator('.sale-summary .sale-total', { hasText: 'L 203.00' }).waitFor();

  // En la búsqueda, Ctrl+Supr no quita líneas.
  await page.keyboard.press('F2');
  await page.keyboard.press('Control+Delete');
  assert.equal((await lineNames(page)).length, 2);

  // Un cobro rechazado se lleva el id de esta venta. El registro va por fuera de la respuesta simulada.
  await fakeApiResponses(app, {});
  const saleIds = await recordSaleIds(app);
  await fakeApiResponses(app, { 'sales.create': { ok: false, message: 'Revisar el monto.', field: 'payments' } });
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await checkout.getByText('Revisar el monto.').waitFor();
  await page.keyboard.press('Escape');
  await checkout.waitFor({ state: 'detached' });
  await fakeApiResponses(app, {});

  await page.getByRole('button', { name: 'Vaciar venta' }).click();
  const confirm = page.getByRole('dialog', { name: 'Vaciar la venta' });
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  assert.equal((await lineNames(page)).length, 2);
  await page.getByRole('button', { name: 'Vaciar venta' }).click();
  await confirm.getByRole('button', { name: 'Vaciar venta' }).click();
  await page.getByText('La venta está vacía.', { exact: false }).waitFor();
  await page.getByText('Venta vaciada.').waitFor();

  await addByKeyboard(page, 'MED-001');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F8');
  // Enter antes de que Cobrar tome el foco se perdía y la venta no se cobraba.
  await checkout.waitFor();
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Venta P-000001 guardada' }).waitFor();
  const ids = await saleIds();
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
});

test('Vender: avisos de la capa de datos en su línea, descuentos que ya no caben, Sin existencia una vez y efectivo que no alcanza', async (t) => {
  const { app, page, dataDir } = await launchTemp(t);
  const { meloxicam } = await catalog(page);
  const gasa = await api(page, 'products.create', {
    code: 'CUR-001',
    name: 'Gasa estéril',
    categoryId: meloxicam.categoryId,
    unitId: meloxicam.unitId,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  });
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');

  // Sin existencia pregunta una vez por venta.
  await addByKeyboard(page, 'CUR-001');
  await page.getByRole('dialog', { name: 'Sin existencia registrada' }).getByRole('button', { name: 'Vender sin existencia' }).click();
  await page.getByRole('textbox', { name: 'Cantidad de Gasa estéril' }).waitFor();
  await addByKeyboard(page, 'CUR-001');
  await page.waitForFunction(() => document.querySelector('[aria-label="Cantidad de Gasa estéril"]')?.value === '2');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Quitar Gasa estéril' }).click();

  // El precio cambió con la venta abierta: Cobrar se cierra y el aviso queda en la línea, con el cursor en Quitar.
  await addByKeyboard(page, 'MED-001');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await api(page, 'products.update', { ...meloxicam, id: meloxicam.id, priceCents: 350 });
  await page.keyboard.press('F8');
  // Cobrar se abre después de revisar la caja: un Enter antes de que exista se pierde.
  await page.getByRole('dialog', { name: 'Cobrar' }).waitFor();
  await page.keyboard.press('Enter');
  const row = page.locator('tr[data-line]', { hasText: 'Meloxicam 15 mg' });
  await row.getByText('El precio de Meloxicam 15 mg cambió. Quitar la línea y volver a agregarla.').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await focused(page), 'Quitar Meloxicam 15 mg');
  // Agregarlo de nuevo toma el precio de ahora y quita el aviso.
  await addByKeyboard(page, 'MED-001');
  await row.getByText('L 7.00').waitFor();
  assert.equal(await row.locator('.field-error:not(:empty)').count(), 0);

  // Un descuento de la línea que ya no cabe se marca en ella y F8 lleva a su botón Descuento.
  await page.getByRole('button', { name: 'Descuento a Meloxicam 15 mg' }).click();
  const discount = page.getByRole('dialog', { name: 'Descuento a Meloxicam 15 mg' });
  await page.keyboard.press('ArrowDown');
  await discount.getByLabel('Monto (L)').fill('6');
  await page.keyboard.press('Enter');
  await discount.waitFor({ state: 'detached' });
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).fill('1');
  await row.getByText('El descuento no puede pasar del importe. Escribir un monto menor.').waitFor();
  await page.keyboard.press('F8');
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await focused(page), 'Descuento a Meloxicam 15 mg');
  await page.keyboard.press('Enter');
  await discount.getByRole('button', { name: 'Quitar el descuento' }).click();
  // La línea se dibujó de nuevo: el foco queda en su botón Descuento, no se pierde.
  assert.equal(await focused(page), 'Descuento a Meloxicam 15 mg');

  // El descuento al total que ya no cabe se avisa encima de Cobrar y el resumen lo sigue mostrando.
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).fill('3');
  await page.keyboard.press('F6');
  const total = page.getByRole('dialog', { name: 'Descuento al total' });
  await page.keyboard.press('ArrowDown');
  await total.getByLabel('Monto (L)').fill('8');
  await page.keyboard.press('Enter');
  await total.waitFor({ state: 'detached' });
  // Se abrió desde la cantidad, que se dibujó de nuevo: el foco va al botón que abre el descuento al total.
  assert.equal(await focused(page), 'Cambiar descuento al total (F6)');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).fill('2');
  await page.locator('.sale-problem', { hasText: 'El descuento no puede pasar del total. Escribir un monto menor.' }).waitFor();
  await page.locator('.sale-row', { hasText: 'Descuento al total' }).getByText('-L 8.00').waitFor();
  await page.keyboard.press('F8');
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await focused(page), 'Cambiar descuento al total (F6)');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).fill('3');

  // Un aviso de la capa de datos sobre el descuento al total cierra Cobrar y queda encima de Cobrar.
  await fakeApiResponses(app, {
    'sales.create': { ok: false, message: 'El descuento no puede pasar del total. Escribir un monto menor.', field: 'totalDiscount' },
  });
  await page.keyboard.press('F8');
  await page.getByRole('dialog', { name: 'Cobrar' }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.sale-problem', { hasText: 'El descuento no puede pasar del total.' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await focused(page), 'Cambiar descuento al total (F6)');
  await fakeApiResponses(app, {});

  // Cambiar la unidad quita el descuento de la línea y lo dice.
  await addByKeyboard(page, 'ALI-001');
  await page.getByRole('button', { name: 'Descuento a Concentrado para cerdo' }).click();
  await page.getByRole('dialog', { name: 'Descuento a Concentrado para cerdo' }).getByLabel('Porcentaje').fill('10');
  await page.keyboard.press('Enter');
  await page.getByRole('combobox', { name: 'Unidad de Concentrado para cerdo' }).click();
  await page.getByRole('option', { name: /Saco de 100 libras/ }).click();
  await page.getByText('Descuento quitado de Concentrado para cerdo: cambió la unidad.').waitFor();

  // El efectivo recibido que no alcanza se avisa mientras se escribe.
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('5');
  await checkout.getByText(/El efectivo recibido no alcanza: faltan L /).waitFor();
  await checkout.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('');
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await page.getByRole('dialog', { name: 'Venta P-000001 guardada' }).waitFor();
  assert.equal(stockOf(dataDir, gasa.id), 0);
});

test('Vender: a 1366x768 y a 1024x640 la tabla cabe sin desplazarse de lado, y a 1024x640 el total y Cobrar se ven', async (t) => {
  const { app, page } = await launchTemp(t);
  const { meloxicam } = await catalog(page);
  const largo = await api(page, 'products.create', {
    code: 'LARGO-0000000001',
    name: 'Suplemento vitamínico y mineral para bovinos de engorde, cubeta grande',
    categoryId: meloxicam.categoryId,
    unitId: meloxicam.unitId,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 12345,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: largo.id, quantityMilli: 5000, unitCostCents: 100 });
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  for (const [i, code] of ['LARGO', 'ALI-001', 'consulta', 'MED-001'].entries()) {
    await addByKeyboard(page, code);
    await page.locator('.sale-lines tbody tr').nth(i).waitFor();
  }
  await page.getByRole('combobox', { name: 'Unidad de Concentrado para cerdo' }).click();
  await page.getByRole('option', { name: /Saco de 100 libras/ }).click();
  // La pantalla de la computadora de pruebas de Windows no admite 1366 px: ahí se prueba solo 1024x640.
  const screenWidth = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize.width);
  const sizes = [
    [1366, 768],
    [1024, 640],
  ].filter(([width]) => width <= screenWidth);
  assert.ok(
    sizes.some(([width]) => width === 1024),
    `la pantalla mide ${screenWidth} px`,
  );
  for (const [width, height] of sizes) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
    await page.waitForFunction((w) => window.innerWidth === w, width);
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = await page.evaluate(() => {
      const wrap = document.querySelector('.sale-lines').closest('.table-wrap');
      const charge = document.querySelector('.sale-charge').getBoundingClientRect();
      const total = document.querySelector('.sale-summary .sale-total').getBoundingClientRect();
      return { scroll: wrap.scrollWidth, client: wrap.clientWidth, bottom: Math.max(charge.bottom, total.bottom), height: innerHeight };
    });
    assert.ok(box.scroll <= box.client, `${width}: la tabla mide ${box.scroll} y caben ${box.client}`);
    assert.ok(box.bottom <= box.height, `${width}: Cobrar termina en ${box.bottom} de ${box.height}`);
  }
});

test('Issue 71: F1 con Cobrar abierto muestra la ayuda en un panel y Cobrar sigue con lo escrito', async (t) => {
  const { page } = await launchTemp(t);
  await catalog(page);
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  await addByKeyboard(page, 'MED-001');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('500');
  const typed = await page.evaluate(() => document.activeElement.value);
  assert.equal(typed, '500');
  const fields = () => checkout.evaluate((el) => [...el.querySelectorAll('input')].map((input) => input.value));
  const before = await fields();

  await page.keyboard.press('F1');
  const panel = page.getByRole('dialog', { name: 'Ayuda: Vender' });
  await panel.waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/vender');
  assert.ok(await checkout.isVisible());
  assert.equal(await focused(page), 'Cerrar ayuda');
  assert.ok(!(await panel.textContent()).includes('null'));
  assert.equal(await panel.locator('h2').count(), 1);
  // Tab no sale del panel, y Alt+2 o F1 no llegan a Cobrar.
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  assert.ok(await panel.evaluate((el) => el.contains(document.activeElement)));
  await page.keyboard.press('F1');
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('7');
  assert.ok(await panel.isVisible());
  assert.deepEqual(await fields(), before);
  // El foco no se queda en la ventana de abajo: Enter ahí cobraría sin verla.
  await checkout.locator('button[type="submit"]').evaluate((el) => el.focus());
  assert.ok(await panel.evaluate((el) => el.contains(document.activeElement)));
  // Un enlace abre la otra página en el mismo panel, sin cambiar de pantalla.
  await panel.getByRole('link', { name: 'Cobrar y pago mixto' }).first().click();
  await page.getByRole('dialog', { name: 'Ayuda: Cobrar y pago mixto' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/vender');

  // Esc cierra solo el panel: Cobrar sigue con el monto y el foco vuelve al campo.
  await page.keyboard.press('Escape');
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  assert.ok(await checkout.isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.value), '500');
  assert.ok(await checkout.evaluate((el) => el.contains(document.activeElement)));

  // Cerrar ayuda hace lo mismo.
  await page.keyboard.press('F1');
  await panel.getByRole('button', { name: 'Cerrar ayuda' }).click();
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  assert.ok(await checkout.isVisible());

  // Un clic fuera del panel lo cierra y el foco vuelve a Cobrar.
  await page.keyboard.press('F1');
  await panel.waitFor();
  await page.mouse.click(10, 10);
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  assert.ok(await checkout.evaluate((el) => el.contains(document.activeElement)));

  // Un recorrido guiado termina al abrir el panel, para que sus teclas y su globo no queden encima.
  await page.evaluate(async () => (await import('app://local/js/ui/tour.js')).startTour('guia-hacer-una-venta'));
  await page.locator('.tour').waitFor();
  await page.keyboard.press('F1');
  await panel.waitFor();
  assert.equal(await page.locator('.tour, .tour-ring').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  assert.ok(await checkout.evaluate((el) => el.contains(document.activeElement)));
  assert.deepEqual(await fields(), before);

  // Sin ventana abierta, F1 sigue abriendo la página de ayuda.
  await checkout.getByRole('button', { name: 'Cancelar' }).click();
  await checkout.getByRole('button', { name: 'Descartar cambios' }).click();
  await checkout.waitFor({ state: 'detached' });
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/vender', 'Ayuda: Vender');
});

test('Issue 71: si la ventana se cierra con el panel abierto, el panel también se cierra', async (t) => {
  const { page } = await launchTemp(t);
  await catalog(page);
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  await addByKeyboard(page, 'MED-001');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('F1');
  await page.getByRole('dialog', { name: 'Ayuda: Vender' }).waitFor();
  // Como cuando Cobrar termina de guardar con el panel abierto.
  await page.evaluate(async () => (await import('app://local/js/ui/modal.js')).closeOpenModal());
  await page.locator('.help-panel').waitFor({ state: 'detached' });
  await checkout.waitFor({ state: 'detached' });
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
});

test('Vender con la ventana chica: el descuento al total desde la búsqueda deja el foco ahí y el aviso no tapa la línea agregada', async (t) => {
  const { app, page } = await launchTemp(t);
  await catalog(page);
  await signOut(page, 'Administrador');
  await signIn(page, 'cajero');
  // La ventana mínima: 1366x768 con la escala de Windows al 150 %.
  await fitWindow(app, page, { width: 900, height: 460 });
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  for (const code of ['MED-001', 'ALI-001', 'SRV-001']) {
    await addByKeyboard(page, code);
    const toast = page.locator('.toast', { hasText: 'Agregado a la venta' });
    await toast.waitFor();
    const [line, notice] = await Promise.all([page.locator('main tbody tr').last().boundingBox(), toast.boundingBox()]);
    assert.ok(line.y + line.height <= notice.y, `${code}: la línea llega a ${line.y + line.height} y el aviso empieza en ${notice.y}`);
  }
  await page.keyboard.press('F2');
  await page.keyboard.press('F6');
  const total = page.getByRole('dialog', { name: 'Descuento al total' });
  await total.getByLabel('Porcentaje').fill('10');
  await page.keyboard.press('Enter');
  await total.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.closest('.search-box') !== null), true);
});
