import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, launchTemp, readDb, waitForScreen } from './helpers.js';

// Lo que esta prueba no repite: el proceso que muere a mitad del guardado está en test/integration/sales-interrupted.test.js,
// los avisos de cada pantalla en vender.test.js y ventas.test.js, y el doble Enter al cobrar en vender.test.js.

// Existencia de cada lote como suma de sus movimientos (RD-28), del que vence antes al último.
const lotQuantities = (dataDir, itemId) =>
  readDb(
    dataDir,
    `SELECT coalesce(sum(m.qty_milli), 0) AS total FROM lots l LEFT JOIN inventory_movements m ON m.lot_id = l.id
     WHERE l.item_id = ? GROUP BY l.id ORDER BY l.expires_on, l.id`,
    itemId,
  ).map((r) => r.total);

const goTo = (page, hash) => page.evaluate((h) => (location.hash = h), hash);

test('Fase 5 de punta a punta: venta con el teclado que toma dos lotes, devolución, anulación, Vendido hoy y las ayudas', async (t) => {
  // Todo lo hace el cajero, también el catálogo y la entrada de mercadería.
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  const medicinas = await api(page, 'categories.create', { name: 'Medicinas' });
  const alimentos = await api(page, 'categories.create', { name: 'Alimentos' });
  const pastilla = await api(page, 'units.create', { name: 'pastilla' });
  const libra = await api(page, 'units.create', { name: 'libra' });
  const meloxicam = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: medicinas.id,
    unitId: pastilla.id,
    allowsFraction: false,
    tracksExpiry: true,
    costCents: 150,
    priceCents: 300,
  });
  const concentrado = await api(page, 'products.create', {
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: alimentos.id,
    unitId: libra.id,
    allowsFraction: true,
    tracksExpiry: false,
    costCents: 800,
    priceCents: 950,
  });
  await api(page, 'saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 });
  const retirado = await api(page, 'products.create', {
    code: 'OLD-001',
    name: 'Desparasitante retirado',
    categoryId: medicinas.id,
    unitId: pastilla.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 200,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: retirado.id, quantityMilli: 5000, unitCostCents: 100 });
  await api(page, 'products.setActive', { id: retirado.id, active: false });
  await api(page, 'services.create', { code: 'SRV-001', name: 'Consulta general', priceCents: 25000 });
  // Dos lotes de meloxicam: 3 pastillas que vencen antes y 10 que vencen después.
  for (const [quantityMilli, unitCostCents, expiresOn] of [
    [10000, 150, '2099-06-01'],
    [3000, 125, '2099-01-01'],
  ]) {
    await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: meloxicam.id, quantityMilli, unitCostCents, expiresOn });
  }
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: concentrado.id, quantityMilli: 300000, unitCostCents: 800 });
  assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [3000, 10000]);

  // Desde aquí hasta cerrar la venta guardada, solo el teclado.
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('retirado');
  await page.locator('.search-empty', { hasText: 'Nada coincide' }).waitFor();
  await page.keyboard.press('Escape');

  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F4');
  await page.keyboard.type('5');

  await page.keyboard.press('F2');
  await page.keyboard.type('ALI-001');
  await page.locator('.search-option', { hasText: 'Concentrado para cerdo' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Concentrado para cerdo' }).waitFor();
  await page.keyboard.press('F4');
  await page.keyboard.type('2.5');

  await page.keyboard.press('F2');
  await page.keyboard.type('consulta');
  await page.locator('.search-option', { hasText: 'Consulta general' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Precio de Consulta general' }).waitFor();
  // F4 lleva a la cantidad del servicio y Tab a su precio, con el sugerido marcado para escribir encima.
  await page.keyboard.press('F4');
  await page.keyboard.press('Tab');
  await page.keyboard.type('180');
  // 5 × 3.00 + 2.5 × 9.50 + 180.00 = 218.75
  await page.locator('.sale-summary .sale-total', { hasText: 'L 218.75' }).waitFor();

  await page.keyboard.press('F6');
  const discount = page.getByRole('dialog', { name: 'Descuento al total' });
  await discount.waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.type('3.33');
  await page.keyboard.press('Enter');
  await discount.waitFor({ state: 'detached' });
  // 3.33 % de 218.75 = 7.284375, que redondea a 7.28.
  await page.locator('.sale-summary .sale-total', { hasText: 'L 211.47' }).waitFor();

  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByText('L 211.47').first().waitFor();
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('100');
  await page.keyboard.press('Alt+1');
  await page.keyboard.press('Tab');
  await page.keyboard.type('120');
  // Efectivo 111.47 de 120.00 recibidos.
  await checkout.locator('.sale-change', { hasText: 'L 8.53' }).waitFor();
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.locator('.checkout-total', { hasText: 'L 8.53' }).waitFor();
  // La ventana del cambio no hace caso al Enter en los primeros instantes: se repite hasta que cierra.
  for (let tries = 0; tries < 30 && (await saved.count()); tries += 1) {
    await page.keyboard.press('Enter');
    await saved.waitFor({ state: 'detached', timeout: 100 }).catch(() => {});
  }
  await saved.waitFor({ state: 'detached' });
  await page.getByText('La venta está vacía.', { exact: false }).waitFor();

  // Una sola venta, con el pago mixto y el cambio.
  const sales = readDb(
    dataDir,
    `SELECT id, code, subtotal_cents AS subtotal, total_discount_rate AS rate, total_discount_cents AS discount,
            total_cents AS total, cash_received_cents AS received, change_cents AS change FROM sales`,
  );
  assert.equal(sales.length, 1);
  const [first] = sales;
  const { id: firstId, ...firstData } = first;
  assert.deepEqual(firstData, { code: 'P-000001', subtotal: 21875, rate: 333, discount: 728, total: 21147, received: 12000, change: 853 });
  assert.deepEqual(readDb(dataDir, 'SELECT method, amount_cents AS amount FROM sale_payments ORDER BY method'), [
    { method: 'cash', amount: 11147 },
    { method: 'transfer', amount: 10000 },
  ]);

  // Las líneas cuadran con la venta: su parte del descuento suma el descuento al total y sus netos suman el total.
  const lines = readDb(
    dataDir,
    `SELECT item_name AS name, qty_milli AS qty, unit_price_cents AS price, suggested_price_cents AS suggested,
            gross_cents AS gross, total_discount_share_cents AS share, net_cents AS net, cost_cents AS cost
     FROM sale_lines WHERE sale_id = ? ORDER BY position`,
    firstId,
  );
  // El descuento se reparte según el importe: 7.28 × 15.00 / 218.75 = 0.4992, que redondea a 0.50.
  assert.deepEqual(
    lines.map((l) => [l.name, l.qty, l.price, l.suggested, l.gross, l.share, l.net]),
    [
      ['Meloxicam 15 mg', 5000, 300, null, 1500, 50, 1450],
      ['Concentrado para cerdo', 2500, 950, null, 2375, 79, 2296],
      ['Consulta general', 1000, 18000, 25000, 18000, 599, 17401],
    ],
  );
  const sum = (key) => lines.reduce((total, l) => total + l[key], 0);
  assert.equal(sum('gross'), first.subtotal);
  assert.equal(sum('share'), first.discount);
  assert.equal(sum('net'), first.total);

  // La venta toma las 3 pastillas del lote que vence antes y 2 del siguiente: el costo es 3 × 1.25 + 2 × 1.50.
  assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [0, 8000]);
  assert.equal(lines[0].cost, 675);
  assert.deepEqual(lotQuantities(dataDir, concentrado.id), [297500]);

  // F1 en Vender abre su ayuda.
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/vender', 'Ayuda: Vender');

  // Devolución parcial: 3 de las 5 pastillas vuelven primero al último lote del que salieron, y después al anterior.
  await goTo(page, `#/ventas/${firstId}`);
  await page.getByRole('heading', { name: 'Venta P-000001' }).waitFor();
  await page.getByRole('button', { name: 'Registrar devolución' }).click();
  const returnForm = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
  await returnForm.getByRole('textbox', { name: 'Cantidad a devolver de Meloxicam 15 mg' }).fill('3');
  // Lo cobrado por las 5 fue 14.50: por 3 se devuelven 8.70.
  await returnForm.locator('.checkout-total', { hasText: 'L 8.70' }).waitFor();
  await returnForm.getByLabel('Motivo de la devolución').fill('El perro no las necesitó');
  await returnForm.getByRole('button', { name: 'Registrar devolución' }).click();
  await page.locator('.toast', { hasText: 'Devolución registrada en la venta P-000001.' }).waitFor();
  assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [1000, 10000]);
  assert.deepEqual(readDb(dataDir, 'SELECT refund_cents AS refund FROM sale_returns'), [{ refund: 870 }]);

  // Una segunda venta de 4 pastillas toma la que volvió al primer lote y 3 del siguiente; anularla las regresa a cada uno.
  const second = (
    await api(page, 'sales.create', {
      id: crypto.randomUUID(),
      lines: [{ itemId: meloxicam.id, saleUnitId: null, quantityMilli: 4000, priceCents: 300, discount: null }],
      totalDiscount: null,
      payments: [{ method: 'card', amountCents: 1200 }],
      cashReceivedCents: null,
    })
  ).sale;
  assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [0, 7000]);
  await goTo(page, `#/ventas/${second.id}`);
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await page.getByRole('button', { name: 'Anular venta' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular la venta P-000002' });
  await voidForm.getByLabel('Motivo de la anulación').fill('Se cobró dos veces');
  await voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular venta' }).click();
  await voidForm.getByText('Esta acción no se puede deshacer.').waitFor();
  await voidForm.locator('.modal-bar').getByRole('button', { name: 'Anular venta' }).click();
  await page.locator('.toast', { hasText: 'Venta P-000002 anulada.' }).waitFor();
  assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [1000, 10000]);

  // La lista dice el estado de cada venta y Vendido hoy cuenta la primera menos lo devuelto, sin la anulada.
  await page.getByRole('link', { name: 'Volver a Ventas registradas' }).click();
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.locator('tbody tr', { hasText: 'P-000002' }).getByText('Anulada').waitFor();
  await page.locator('tbody tr', { hasText: 'P-000001' }).getByText('Con devolución').waitFor();
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/ventas-del-dia', 'Ayuda: Ventas registradas');
  await page.getByRole('link', { name: 'Inicio' }).click();
  const tile = page.locator('.stat-tile', { hasText: 'Vendido hoy' });
  await tile.getByText('1 venta.', { exact: false }).waitFor();
  // 211.47 - 8.70
  assert.match(await tile.textContent(), /L\s*202\.77/);

  // Las páginas y las guías de la fase están en el índice de la ayuda.
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const pages = await page.locator('#help-results li').allTextContents();
  for (const title of [
    'Vender',
    'Cobrar y pago mixto',
    'Descuentos',
    'Ventas registradas',
    'Anular una venta',
    'Devoluciones',
    'Atajos de teclado',
  ]) {
    assert.ok(pages.includes(title), `falta la página ${title}`);
  }
  const guides = await page.locator('#help-guides li').allTextContents();
  assert.ok(guides.includes('Hacer una venta') && guides.includes('Registrar una devolución'), guides.join(', '));
  await page.locator('#help-guides').getByRole('link', { name: 'Hacer una venta' }).click();
  await waitForScreen(page, '#/ayuda/guia-hacer-una-venta', 'Guía: Hacer una venta');
  await page.getByRole('link', { name: 'Ventana Cobrar' }).click();
  await waitForScreen(page, '#/ayuda/cobrar-y-pago-mixto', 'Ayuda: Cobrar y pago mixto');
  await goTo(page, '#/ayuda/guia-registrar-una-devolucion');
  await waitForScreen(page, '#/ayuda/guia-registrar-una-devolucion', 'Guía: Registrar una devolución');
  await page.getByRole('link', { name: 'Ventana Devolución' }).click();
  await waitForScreen(page, '#/ayuda/devoluciones', 'Ayuda: Devoluciones');
});
