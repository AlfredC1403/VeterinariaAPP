import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { api, auditLog, closeSaved, goTo, launchTemp, readDb, waitForScreen } from './helpers.js';
import { formatMoney } from '../../src/renderer/js/shared/format.js';

// Lo que esta prueba no repite: la caja de ayer sin cerrar, el reloj atrasado, la anulación de una salida, la apertura
// desde un abono o una devolución y los avisos de cada ventana están en caja.test.js; la venta a las 11:58 PM con el
// cierre a las 12:05 AM, los reintentos y los permisos, en test/integration/cash.test.js.

// Efectivo que tiene que haber, contado directo de las tablas y sin el resumen de la app (plan, Fase 7).
// Suma todas las filas, así que vale solo con una caja y sin ventas ni abonos anulados.
function expectedFromTables(dataDir) {
  const one = (sql) => readDb(dataDir, sql)[0].n;
  assert.equal(one('SELECT count(*) AS n FROM cash_sessions'), 1);
  assert.equal(one('SELECT count(*) AS n FROM sale_voids'), 0);
  assert.equal(one('SELECT count(*) AS n FROM credit_payment_voids'), 0);
  return (
    one('SELECT opening_fund_cents AS n FROM cash_sessions') +
    one("SELECT coalesce(sum(amount_cents), 0) AS n FROM sale_payments WHERE method = 'cash'") +
    one("SELECT coalesce(sum(amount_cents), 0) AS n FROM credit_payment_methods WHERE method = 'cash'") -
    one(
      `SELECT coalesce(sum(r.refund_cents - coalesce(c.credit_cents, 0)), 0) AS n
       FROM sale_returns r LEFT JOIN sale_return_credits c ON c.return_id = r.id`,
    ) -
    one(
      `SELECT coalesce(sum(w.amount_cents), 0) AS n FROM cash_withdrawals w
       WHERE NOT EXISTS (SELECT 1 FROM cash_withdrawal_voids v WHERE v.withdrawal_id = w.id)`,
    )
  );
}

// Lo que muestra Caja en Efectivo esperado tiene que ser lo de las tablas, y lo esperado.
async function checkExpected(page, dataDir, cents) {
  assert.equal(expectedFromTables(dataDir), cents);
  // Volver a la misma dirección no redibuja Caja; pasar por Vender sí.
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  const row = page.locator('.cash-table tfoot tr', { hasText: 'Efectivo esperado' });
  await row.getByText(formatMoney(cents), { exact: true }).waitFor();
}

async function closeCash(page, countedText, differenceText) {
  await page.getByRole('button', { name: /^Cerrar la caja del/ }).click();
  const close = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
  await close.getByLabel('Efectivo contado en la gaveta (L)').fill(countedText);
  await close.getByText(`Diferencia: ${differenceText}`).waitFor();
  await close.getByRole('button', { name: 'Cerrar caja' }).click();
  await page.locator('.toast', { hasText: differenceText }).waitFor();
  await page.locator('.page-head').getByText('Cerrada', { exact: true }).waitFor();
}

test('Fase 7 de punta a punta: el día completo con mercadería, venta mixta, crédito, abono, devolución y gasto, cuadrado al centavo', async (t) => {
  const { page, dataDir } = await launchTemp(t, {
    user: 'cajero',
    cash: false,
    seed: (db) => {
      db.prepare('UPDATE branch_settings SET fixed_fund_cents = 100000').run();
    },
  });

  // Mercadería de la Fase 4.
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 2000,
    priceCents: 10000,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: product.id, quantityMilli: 50000, unitCostCents: 2000 });

  // Primer cobro con el teclado: la caja se abre con el fondo fijo y sigue el cobro, con tarjeta y efectivo.
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F4');
  await page.keyboard.type('3');
  await page.locator('.sale-summary .sale-total', { hasText: 'L 300.00' }).waitFor();
  await page.keyboard.press('F8');
  const open = page.getByRole('dialog', { name: 'Abrir caja' });
  await open.waitFor();
  assert.equal(await open.getByLabel('Fondo de apertura (L)').inputValue(), '1000.00');
  await page.keyboard.press('Enter');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByText('L 300.00').first().waitFor();
  await page.keyboard.press('Alt+3');
  await page.keyboard.type('120');
  await page.keyboard.press('Alt+1');
  await page.keyboard.press('Tab');
  await page.keyboard.type('200');
  await checkout.locator('.sale-change', { hasText: 'L 20.00' }).waitFor();
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.waitFor();
  await closeSaved(page, saved);
  const [sale] = readDb(dataDir, 'SELECT id FROM sales');
  const [line] = readDb(dataDir, 'SELECT id FROM sale_lines WHERE sale_id = ?', sale.id);
  // 1,000 de fondo + 180 en efectivo.
  await checkExpected(page, dataDir, 118000);

  // Crédito de la Fase 6 con L 50 pagados, abono mixto y devolución de una pastilla de la primera venta.
  const customer = await api(page, 'customers.create', { name: 'María Gómez', creditLimitCents: 100000 });
  await api(page, 'sales.create', {
    id: crypto.randomUUID(),
    lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: 2000, priceCents: 10000, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 5000 }],
    cashReceivedCents: null,
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  await api(page, 'credit.pay', {
    id: crypto.randomUUID(),
    customerId: customer.id,
    payments: [
      { method: 'cash', amountCents: 3000 },
      { method: 'transfer', amountCents: 2000 },
    ],
    cashReceivedCents: null,
  });
  await api(page, 'sales.return', {
    id: crypto.randomUUID(),
    saleId: sale.id,
    reason: 'Venía dañado',
    lines: [{ saleLineId: line.id, quantityMilli: 1000 }],
  });
  // 1,000 de fondo + 180 de la venta mixta + 50 de la prima + 30 del abono - 100 devueltos.
  await checkExpected(page, dataDir, 116000);

  // Gasto desde Caja.
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  const withdrawal = page.getByRole('dialog', { name: 'Registrar salida para gastos' });
  await withdrawal.getByLabel('Monto (L)').fill('25.50');
  await withdrawal.getByLabel('Motivo').fill('Pago de agua');
  await withdrawal.getByRole('button', { name: 'Registrar salida' }).click();
  await page.locator('.toast', { hasText: 'Salida registrada.' }).waitFor();
  await checkExpected(page, dataDir, 113450);

  // Los métodos de pago suman ventas y abonos.
  const methods = page.locator('section', { has: page.getByRole('heading', { name: 'Por método de pago' }) });
  const total = (name) => methods.locator('tbody tr', { hasText: name }).locator('td').last().textContent();
  assert.equal(await total('Tarjeta'), 'L 120.00');
  assert.equal(await total('Transferencia'), 'L 20.00');

  // Cierre con faltante.
  await closeCash(page, '1,130', 'Faltan L 4.50');
  const [first] = readDb(dataDir, 'SELECT expected_cash_cents AS expected, counted_cash_cents AS counted FROM cash_closings');
  assert.deepEqual({ ...first }, { expected: 113450, counted: 113000 });

  // Reapertura auditada y cierre otra vez, ahora con sobrante. El primer cierre no cambia.
  await page.getByRole('button', { name: 'Reabrir la caja' }).click();
  const reopen = page.getByRole('dialog', { name: /^Reabrir la caja del/ });
  await reopen.getByLabel('Motivo de la reapertura').fill('Se contó mal el efectivo');
  await reopen.getByRole('button', { name: 'Reabrir caja' }).click();
  await page.locator('.toast', { hasText: 'reabierta.' }).waitFor();
  await closeCash(page, '1,140', 'Sobran L 5.50');
  assert.deepEqual(
    readDb(dataDir, 'SELECT counted_cash_cents AS counted FROM cash_closings ORDER BY created_at, rowid').map((r) => r.counted),
    [113000, 114000],
  );
  const reopened = auditLog(dataDir).filter((r) => r.action === 'cash_reopened');
  assert.equal(reopened.length, 1);
  assert.equal(reopened[0].username, 'cajero');
  assert.equal(JSON.parse(reopened[0].after_value).cashReason, 'Se contó mal el efectivo');
  await page.getByText('Motivo: Se contó mal el efectivo').waitFor();

  // Con la caja cerrada no se vende sin reabrirla.
  const blocked = await page.evaluate(() =>
    window.api.call('sales.create', {
      id: crypto.randomUUID(),
      lines: [],
      totalDiscount: null,
      payments: [],
      cashReceivedCents: null,
    }),
  );
  assert.equal(blocked.code, 'cash_day_closed');

  // F1 en Caja y las páginas y la guía de la fase en el índice de la ayuda.
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/caja', 'Ayuda: Caja');
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const pages = await page.locator('#help-results li').allTextContents();
  for (const title of ['Caja', 'Abrir caja', 'Salidas para gastos', 'Cerrar caja', 'Reabrir un cierre']) {
    assert.ok(pages.includes(title), `falta la página ${title}`);
  }
  await page.locator('#help-guides').getByRole('link', { name: 'Cerrar la caja' }).click();
  await waitForScreen(page, '#/ayuda/guia-cerrar-la-caja', 'Guía: Cerrar la caja');
  await page.getByRole('link', { name: 'Ventana Cerrar la caja' }).click();
  await waitForScreen(page, '#/ayuda/cerrar-caja', 'Ayuda: Cerrar caja');
});
