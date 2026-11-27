import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, goTo, launchTemp, waitForScreen } from './helpers.js';
import { readXlsx } from '../xlsx-reader.js';

// Lo que esta prueba no repite: cada reporte con su conjunto fijo de datos y los cuadres de varios días están en
// test/integration/reports.test.js; el PDF y el Excel de los 11 reportes contra buildReport, en
// test/integration/report-files.test.js; la paginación, los periodos inválidos y los errores al guardar, en
// test/e2e/reportes.test.js y test/e2e/reportes-descarga.test.js.

const uuid = () => crypto.randomUUID();
const summary = async (page) =>
  Object.fromEntries(
    await page
      .locator('.report-summary div')
      .evaluateAll((items) => items.map((i) => [i.querySelector('dt').textContent, i.querySelector('dd').textContent])),
  );

async function openReport(page, title, key) {
  await goTo(page, '#/reportes');
  await waitForScreen(page, '#/reportes', 'Reportes');
  await page.getByRole('link', { name: title, exact: true }).click();
  await waitForScreen(page, `#/reportes/${key}`, title);
  await page.locator('.report-summary').waitFor();
  return summary(page);
}

test('Fase 9 de punta a punta: un día de ventas cuadra en Ventas, Ganancia, Cierre de caja y Salidas, y el Excel tiene las mismas cifras', async (t) => {
  const { app, page } = await launchTemp(t, { user: 'cajero' });

  // Dos lotes de distinto costo: las primeras 10 pastillas cuestan L 3.00 y las siguientes L 4.00.
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 300,
    priceCents: 1000,
  });
  await api(page, 'inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 10000, unitCostCents: 300 });
  await api(page, 'inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 10000, unitCostCents: 400 });
  const consulta = await api(page, 'services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 });
  const customer = await api(page, 'customers.create', { name: 'Juan Pérez', identity: null, phone: null, creditLimitCents: 100000 });
  const line = (item, quantityMilli, priceCents) => ({ itemId: item.id, saleUnitId: null, quantityMilli, priceCents, discount: null });
  const sell = (lines, payments, credit = null) =>
    api(page, 'sales.create', { id: uuid(), lines, totalDiscount: null, payments, cashReceivedCents: null, credit });

  // 12 pastillas en efectivo (L 120.00, costo 10 x 3.00 + 2 x 4.00 = L 38.00), la consulta cobrada a L 250.00 con
  // tarjeta, 1 pastilla a crédito (costo L 4.00) y una venta anulada que no cuenta en ningún reporte.
  await sell([line(product, 12000, 1000)], [{ method: 'cash', amountCents: 12000 }]);
  await sell([line(consulta, 1000, 25000)], [{ method: 'card', amountCents: 25000 }]);
  await sell([line(product, 1000, 1000)], [], { customerId: customer.id, overLimitAccepted: false });
  const { sale: voided } = await sell([line(product, 1000, 1000)], [{ method: 'cash', amountCents: 1000 }]);
  await api(page, 'sales.void', { id: uuid(), saleId: voided.id, reason: 'Cobro repetido' });
  await api(page, 'cash.withdraw', { id: uuid(), amountCents: 5000, reason: 'Agua' });

  const sales = await openReport(page, 'Ventas', 'ventas');
  assert.equal(sales.Ventas, '3');
  assert.equal(sales.Productos, 'L 130.00');
  assert.equal(sales.Servicios, 'L 250.00');
  assert.equal(sales['Total vendido'], 'L 380.00');
  await page.locator('section.panel', { hasText: 'Cobro repetido' }).waitFor();

  const profit = await openReport(page, 'Ganancia', 'ganancia');
  assert.equal(profit['Costo de los productos'], 'L 42.00');
  assert.equal(profit['Ganancia en productos'], 'L 88.00');
  assert.equal(profit['Ganancia en productos más servicios'], 'L 338.00');

  const cash = await openReport(page, 'Cierre de caja', 'cierre-de-caja');
  assert.equal(cash.Ventas, 'L 380.00');
  assert.equal(cash['Salidas para gastos'], 'L 50.00');
  assert.equal(cash['Ventas anuladas en la misma caja, que no cuentan'], 'L 10.00');
  const methods = page.locator('section.panel', { has: page.getByRole('heading', { name: 'Por método de pago' }) });
  for (const [method, amount] of [
    ['Efectivo', 'L 120.00'],
    ['Tarjeta', 'L 250.00'],
    ['A crédito', 'L 10.00'],
  ]) {
    await methods.locator('tbody tr', { hasText: method }).getByText(amount, { exact: true }).first().waitFor();
  }

  // El Excel del cierre tiene las cifras de la pantalla.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-fase9-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cierre.xlsx');
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p });
  }, file);
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  await page.locator('.toast', { hasText: 'Reporte guardado: cierre.xlsx' }).waitFor();
  const book = readXlsx(fs.readFileSync(file));
  const resumen = book.sheets.find((s) => s.name === 'Resumen');
  const fileText = JSON.stringify(resumen.rows);
  for (const label of ['Ventas', 'Salidas para gastos']) assert.ok(fileText.includes(label), `falta ${label} en el Excel`);
  assert.ok(fileText.includes('380'), 'el Excel no tiene las ventas del día');

  const withdrawals = await openReport(page, 'Salidas de caja', 'salidas-de-caja');
  assert.equal(withdrawals['Total de las salidas'], 'L 50.00');

  // F1 en un reporte y las páginas de la ayuda de la fase.
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reporte-salidas-de-caja', 'Ayuda: Salidas de caja');
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const pages = await page.locator('#help-results li').allTextContents();
  for (const title of ['Reportes', 'Descargar en PDF o Excel']) assert.ok(pages.includes(title), `falta la página ${title}`);
});
