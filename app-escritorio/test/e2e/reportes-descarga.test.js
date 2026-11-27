import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, errorLog, goTo, launchTemp, waitForLog, waitForScreen } from './helpers.js';
import { readXlsx } from '../xlsx-reader.js';
import { formatMoney, todayLocal } from '../../src/renderer/js/shared/format.js';
import { SAVE_MESSAGES } from '../../src/main/report-download.js';

// Las cifras de cada reporte en PDF y Excel, comparadas con buildReport para los 11 reportes, están en
// test/integration/report-files.test.js; aquí se descarga desde la pantalla con el diálogo de Windows simulado.

const uuid = () => crypto.randomUUID();
const panel = (page, title) => page.locator('section.panel', { has: page.getByRole('heading', { name: title, exact: true }) });
const summaryTexts = (page) =>
  page
    .locator('.report-summary div')
    .evaluateAll((items) => items.map((i) => [i.querySelector('dt').textContent, i.querySelector('dd').textContent]));

// Reemplaza el diálogo para guardar: devuelve la ruta que se pase, o lo cancela con null. Con hold, espera a releaseDialog.
async function stubSaveDialog(app, filePath, { hold = false } = {}) {
  await app.evaluate(
    ({ dialog }, [p, wait]) => {
      globalThis.saveDialogs ??= [];
      globalThis.dialogHeld = wait ? new Promise((resolve) => (globalThis.releaseDialog = resolve)) : null;
      dialog.showSaveDialog = async (...args) => {
        globalThis.saveDialogs.push(args.at(-1));
        await globalThis.dialogHeld;
        return p ? { canceled: false, filePath: p } : { canceled: true, filePath: '' };
      };
    },
    [filePath, hold],
  );
}
const saveDialogs = (app) => app.evaluate(() => globalThis.saveDialogs ?? []);

async function seed(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam <15 mg>',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 350,
    priceCents: 1250,
  });
  await api(page, 'inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 20000, unitCostCents: 350 });
  const consulta = await api(page, 'services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 });
  const line = (item, quantityMilli, priceCents) => ({ itemId: item.id, saleUnitId: null, quantityMilli, priceCents, discount: null });
  const sell = (lines, amountCents) =>
    api(page, 'sales.create', {
      id: uuid(),
      lines,
      totalDiscount: null,
      payments: [{ method: 'cash', amountCents }],
      cashReceivedCents: null,
    });
  await sell([line(product, 2000, 1250), line(consulta, 1000, 30000)], 32500);
  const voided = await sell([line(product, 1000, 1250)], 1250);
  await api(page, 'sales.void', { id: uuid(), saleId: voided.sale.id, reason: 'Cobro repetido' });
  for (let i = 1; i <= 27; i += 1) await api(page, 'cash.withdraw', { id: uuid(), amountCents: 100, reason: `Gasto ${i}` });
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-descarga-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

const toastText = (page, text) => page.locator('.toast', { hasText: text });
// Ancho y alto de la hoja del PDF, en puntos: carta es 612 x 792.
const mediaBox = (file) => /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/.exec(fs.readFileSync(file, 'latin1')).slice(1).map(Number);

test('el cajero descarga un reporte en PDF y en Excel con las cifras de la pantalla', async (t) => {
  const { app, page, dataDir } = await launchTemp(t, { user: 'cajero' });
  await seed(page);
  const dir = tempDir(t);
  const today = todayLocal();

  await goTo(page, '#/reportes/ventas');
  await waitForScreen(page, '#/reportes/ventas', 'Ventas');
  await panel(page, 'Productos').locator('tbody tr').first().waitFor();
  const pdfButton = page.getByRole('button', { name: 'Descargar PDF' });
  const excelButton = page.getByRole('button', { name: 'Descargar Excel' });

  // PDF: mientras el diálogo está abierto los dos botones quedan desactivados.
  const pdfFile = path.join(dir, 'ventas.pdf');
  await stubSaveDialog(app, pdfFile, { hold: true });
  await pdfButton.click();
  await page.waitForFunction(() => [...document.querySelectorAll('.report-downloads button')].every((b) => b.disabled));
  assert.equal(await page.locator('.report-downloads button[aria-busy="true"]').textContent(), 'Guardando...');
  await app.evaluate(() => globalThis.releaseDialog());
  await toastText(page, 'Reporte guardado: ventas.pdf').waitFor();
  assert.equal(await pdfButton.isEnabled(), true);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Descargar PDF');
  const [pdfDialog] = await saveDialogs(app);
  assert.equal(path.basename(pdfDialog.defaultPath), `Reporte de ventas ${today}.pdf`);
  assert.deepEqual(pdfDialog.filters, [{ name: 'PDF', extensions: ['pdf'] }]);
  assert.equal(fs.readFileSync(pdfFile).subarray(0, 5).toString(), '%PDF-');
  // Ventas tiene tablas de 4 columnas: hoja carta vertical.
  assert.deepEqual(mediaBox(pdfFile), [612, 792]);

  // Excel con el teclado: las cifras del archivo son las de la pantalla.
  const excelFile = path.join(dir, 'ventas.xlsx');
  await stubSaveDialog(app, excelFile);
  await excelButton.focus();
  await page.keyboard.press('Enter');
  await toastText(page, 'Reporte guardado: ventas.xlsx').waitFor();
  const book = readXlsx(fs.readFileSync(excelFile));
  assert.deepEqual(
    book.sheets.map((s) => s.name),
    ['Resumen', 'Productos', 'Servicios', 'Ventas anuladas'],
  );
  const screenSummary = await summaryTexts(page);
  const fileSummary = book.sheets[0].rows
    .slice(6)
    .map(([label, value]) => [label, label === 'Ventas' ? String(value) : formatMoney(Math.round(value * 100))]);
  assert.deepEqual(fileSummary, screenSummary);
  const products = book.sheets[1];
  assert.deepEqual(products.rows[products.freezeRows], ['Meloxicam <15 mg>', 'MED-001', 2, 'pastilla', 25, 0, 25]);
  assert.deepEqual(await panel(page, 'Productos').locator('tbody tr td').allInnerTexts(), [
    'Meloxicam <15 mg>\nMED-001\nCantidad: 2 pastillas',
    'L 25.00',
    'L 0.00',
    'L 25.00',
  ]);
  const voided = book.sheets[3];
  assert.equal(voided.rows[voided.freezeRows][6], 'Cobro repetido');
  assert.match(book.sheets[0].rows[3][0], new RegExp(`^Generado el ${today} \\d{2}:\\d{2} por Cajero`));

  // Cancelar no guarda nada ni avisa.
  await stubSaveDialog(app, null);
  await pdfButton.click();
  await page.waitForFunction(() => !document.querySelector('.report-downloads button[disabled]'));
  assert.equal((await saveDialogs(app)).length, 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['ventas.pdf', 'ventas.xlsx']);
  assert.equal(await toastText(page, 'Reporte guardado').count(), 2);

  // Una carpeta que ya no existe: el aviso dice qué hacer y el detalle va al log.
  await stubSaveDialog(app, path.join(dir, 'no-existe', 'ventas.xlsx'));
  await excelButton.click();
  await toastText(page, SAVE_MESSAGES.missing).waitFor();
  const logged = await waitForLog(dataDir, 1);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].screen, '#/reportes/ventas');
  assert.match(logged[0].message, /ENOENT/);
  await page.locator('.toast-error').getByRole('button', { name: 'Cerrar' }).click();

  // Con el periodo mal escrito no se abre el diálogo.
  await page.getByRole('radio', { name: 'Rango de fechas' }).click();
  await page.getByLabel('Hasta', { exact: true }).fill('2020-01-01');
  await page.getByLabel('Hasta', { exact: true }).press('Tab');
  await page.getByText('Corregir el periodo para ver el reporte.').waitFor();
  await pdfButton.click();
  assert.equal((await saveDialogs(app)).length, 4);

  // Salidas de caja: el archivo trae las 27 salidas aunque la pantalla muestre 25.
  const withdrawals = path.join(dir, 'salidas.xlsx');
  await stubSaveDialog(app, withdrawals);
  await goTo(page, '#/reportes/salidas-de-caja');
  await waitForScreen(page, '#/reportes/salidas-de-caja', 'Salidas de caja');
  await panel(page, 'Salidas para gastos').locator('tbody tr').first().waitFor();
  assert.equal(await panel(page, 'Salidas para gastos').locator('tbody tr').count(), 25);
  await page.getByRole('button', { name: 'Descargar Excel' }).click();
  await toastText(page, 'Reporte guardado: salidas.xlsx').waitFor();
  const sheet = readXlsx(fs.readFileSync(withdrawals)).sheets[1];
  const rows = sheet.rows.slice(sheet.freezeRows);
  assert.equal(rows.length, 28);
  assert.deepEqual(rows.at(-1), ['Total', null, null, null, 27]);

  // Cuentas por cobrar tiene una tabla de 6 columnas: hoja carta horizontal.
  const wide = path.join(dir, 'cxc.pdf');
  await stubSaveDialog(app, wide);
  await goTo(page, '#/reportes/cuentas-por-cobrar');
  await waitForScreen(page, '#/reportes/cuentas-por-cobrar', 'Cuentas por cobrar');
  await page.getByRole('button', { name: 'Descargar PDF' }).click();
  await toastText(page, 'Reporte guardado: cxc.pdf').waitFor();
  assert.deepEqual(mediaBox(wide), [792, 612]);

  // Inventario no pide periodo: el nombre lleva el día.
  await stubSaveDialog(app, path.join(dir, 'inventario.pdf'));
  await goTo(page, '#/reportes/inventario');
  await waitForScreen(page, '#/reportes/inventario', 'Inventario');
  await page.getByRole('button', { name: 'Descargar PDF' }).click();
  await toastText(page, 'Reporte guardado: inventario.pdf').waitFor();
  assert.equal(path.basename((await saveDialogs(app)).at(-1).defaultPath), `Reporte de inventario ${today}.pdf`);

  // F1 abre la ayuda del reporte, que lleva a la página de la descarga.
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reporte-inventario', 'Ayuda: Inventario');
  await page.getByRole('link', { name: 'Descargar en PDF o Excel' }).click();
  await waitForScreen(page, '#/ayuda/reportes-descargar', 'Ayuda: Descargar en PDF o Excel');
  assert.equal(errorLog(dataDir).length, 1);
});
