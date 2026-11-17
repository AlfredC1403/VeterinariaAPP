import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { fakeApiResponses, launchApp, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

function readDb(dataDir, sql, ...params) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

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
  const dataDir = tempDataDir(t);
  const { app, page: main } = await launchApp(dataDir);
  t.after(() => app.close().catch(() => {}));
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
    .getByRole('textbox', { name: 'Monto (L)' })
    .evaluate((el) => el.value === '576.69' || Promise.reject(el.value));
  await main.keyboard.press('Alt+1');
  await main.keyboard.press('Tab');
  await main.keyboard.type('600');
  await checkout.locator('.sale-change', { hasText: 'L 23.31' }).waitFor();
  // Dos Enter seguidos guardan una sola venta (RD-30).
  await main.keyboard.press('Enter');
  await main.keyboard.press('Enter');
  const saved = main.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.locator('.checkout-total', { hasText: 'L 23.31' }).waitFor();
  await main.keyboard.press('Enter');
  await main.locator('.search-box input').evaluate((el) => document.activeElement === el || Promise.reject(new Error('sin foco')));
  await main.getByText('La venta está vacía.', { exact: false }).waitFor();

  const sales = readDb(dataDir, 'SELECT code, total_cents AS total, cash_received_cents AS cash_received, change_cents AS change FROM sales');
  assert.deepEqual(sales, [{ code: 'P-000001', total: 157669, cash_received: 60000, change: 2331 }]);
  const payments = readDb(dataDir, 'SELECT method, amount_cents AS amount FROM sale_payments ORDER BY method');
  assert.deepEqual(payments, [
    { method: 'cash', amount: 57669 },
    { method: 'transfer', amount: 100000 },
  ]);
  const service = readDb(dataDir, "SELECT unit_price_cents AS unit_price, suggested_price_cents AS suggested_price FROM sale_lines WHERE item_kind = 'service'");
  assert.deepEqual(service, [{ unit_price: 20000, suggested_price: 25000 }]);
  assert.equal(stockOf(dataDir, meloxicam.id), 28000);
  assert.equal(stockOf(dataDir, concentrado.id), 150000);
});

test('Vender: sin existencia y lote vencido piden confirmar, lo desactivado no aparece y los pagos se revisan', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  t.after(() => app.close().catch(() => {}));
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
  await addByKeyboard(page, 'CUR-001');
  await noStock.getByRole('button', { name: 'Vender sin existencia' }).click();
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
  await cash.getByRole('textbox', { name: 'Monto (L)' }).fill('5');
  await checkout.getByText('Faltan L 2.00 para completar el total.').waitFor();
  await checkout.getByRole('button', { name: 'Confirmar cobro' }).click();
  await cash.getByText('Faltan L 2.00 para completar el total.').waitFor();
  await cash.getByRole('textbox', { name: 'Monto (L)' }).fill('7');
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
