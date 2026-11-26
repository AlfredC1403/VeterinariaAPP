import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, auditLog, closeSaved, errorLog, launchTemp, readDb, waitForScreen } from './helpers.js';
import { DISCONNECTED_FILE, OFF_PRINTER, TEST_PRINTER } from '../../src/main/folder-printer.js';
import { NO_PRINTER, PRINT_FAILED } from '../../src/main/tickets.js';

// Carpeta donde la impresora de prueba deja cada ticket como ticket-001.txt.
function printersDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-tickets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const tickets = (dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('ticket-'))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));

async function catalog(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const pastilla = await api(page, 'units.create', { name: 'pastilla' });
  const meloxicam = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: pastilla.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 150,
    priceCents: 300,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: meloxicam.id, quantityMilli: 30000, unitCostCents: 150 });
}

// Vende 1 Meloxicam en efectivo con el teclado y deja abierta la ventana de la venta guardada.
async function sellOne(page, code) {
  await page.evaluate(() => (location.hash = '#/vender'));
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('MED-001');
  await page.locator('.search-option', { hasText: 'Meloxicam' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F8');
  await page.getByRole('dialog', { name: 'Cobrar' }).waitFor();
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: `Venta ${code} guardada` });
  await saved.waitFor();
  return saved;
}

test('el cajero elige la impresora y el ancho, ve la vista previa e imprime el ticket de prueba', async (t) => {
  const dir = printersDir(t);
  const { app, page, dataDir } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_TEST_PRINTERS: dir } });
  await page.getByRole('link', { name: 'Impresora' }).click();
  await waitForScreen(page, '#/impresora', 'Impresora');
  await page.getByText('Sin impresora: las ventas se guardan sin imprimir ticket.').waitFor();
  await page.getByText('80 mm, 48 letras por renglón').waitFor();
  const preview = page.getByLabel('Vista previa del ticket');
  const longest = async () => Math.max(...(await preview.textContent()).split('\n').map((l) => l.length));
  assert.equal(await longest(), 48);
  assert.match(await preview.textContent(), /Ticket de prueba[\s\S]*Atendió: Cajero/);
  // Sin impresora no hay ticket de prueba.
  assert.equal(await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).count(), 0);

  await page.getByRole('button', { name: 'Cambiar impresora' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cambiar impresora' });
  assert.equal(await dialog.evaluate((el) => el.classList.contains('modal-sm')), true);
  const width = dialog.getByLabel('Ancho del papel (mm)');
  await width.fill('57');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await dialog.locator('.field-error', { hasText: 'El ancho del ticket tiene que ser un número entero de 58 a 80.' }).waitFor();
  await width.fill('58.5');
  await dialog.locator('.field-error', { hasText: 'de 58 a 80' }).waitFor();
  await width.fill('58');
  // La lista se abre y se recorre con el teclado (RD-21).
  await dialog.getByRole('combobox', { name: 'Impresora' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: /Térmica de prueba.*Predeterminada de Windows/ }).waitFor();
  await page.getByRole('option', { name: new RegExp(OFF_PRINTER) }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.getByRole('combobox', { name: 'Impresora' }).filter({ hasText: TEST_PRINTER }).waitFor();
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await page.locator('.toast', { hasText: 'Impresora guardada.' }).waitFor();
  await page.locator('dl.facts', { hasText: `Impresora${TEST_PRINTER}` }).waitFor();
  await page.getByText('58 mm, 32 letras por renglón').waitFor();
  assert.equal(await longest(), 32);

  await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).click();
  await page.locator('.toast', { hasText: 'Ticket de prueba enviado a la impresora.' }).waitFor();
  const [printed] = tickets(dir);
  assert.match(printed, new RegExp(`^${TEST_PRINTER}\\n58 mm\\n`));
  assert.match(printed, /Ticket de prueba/);

  // Con la impresora desconectada, el ticket de prueba avisa qué revisar.
  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).click();
  await page.locator('.toast-error', { hasText: PRINT_FAILED }).waitFor();
  assert.equal(tickets(dir).length, 1);

  await page.keyboard.press('F1');
  await page.locator('main h1', { hasText: 'Configurar la impresora' }).waitFor();

  const changes = auditLog(dataDir).filter((r) => r.action === 'settings_updated');
  assert.deepEqual(JSON.parse(changes.at(-1).after_value), { printerName: TEST_PRINTER, ticketWidthMm: 58 });
  assert.equal(changes.at(-1).username, 'cajero');
  assert.deepEqual(
    (await waitForErrors(dataDir, 1)).map((r) => r.screen),
    ['ticket'],
  );
  await app.close();
});

async function waitForErrors(dataDir, count) {
  for (let i = 0; i < 50 && errorLog(dataDir).length < count; i += 1) await new Promise((r) => setTimeout(r, 100));
  return errorLog(dataDir);
}

test('al cobrar sale el ticket; si la impresora falla la venta queda guardada y se reimprime desde la misma ventana', async (t) => {
  const dir = printersDir(t);
  const { page, dataDir } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_TEST_PRINTERS: dir } });
  await catalog(page);

  // Sin impresora elegida la venta se guarda y no se intenta imprimir.
  let saved = await sellOne(page, 'P-000001');
  await saved.waitFor();
  assert.equal(await saved.getByRole('button', { name: 'Reimprimir ticket' }).isVisible(), false);
  assert.equal(await saved.locator('.ticket-status').textContent(), '');
  await closeSaved(page, saved);
  assert.equal(tickets(dir).length, 0);

  await api(page, 'printer.update', { printerName: TEST_PRINTER, ticketWidthMm: 80 });
  saved = await sellOne(page, 'P-000002');
  await saved.getByText('Ticket enviado a la impresora.').waitFor();
  assert.match(tickets(dir)[0], /Venta P-000002[\s\S]*Total +L 3\.00/);
  await closeSaved(page, saved);

  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  saved = await sellOne(page, 'P-000003');
  await saved.getByText(`La venta quedó guardada. ${PRINT_FAILED}`).waitFor();
  const reprint = saved.getByRole('button', { name: 'Reimprimir ticket' });
  fs.rmSync(path.join(dir, DISCONNECTED_FILE));
  await reprint.click();
  await saved.getByText('Ticket enviado a la impresora.').waitFor();
  assert.equal(await reprint.isVisible(), false);
  assert.match(tickets(dir)[1], /Venta P-000003/);
  // Reimprimir desde esta ventana no es una reimpresión: la venta recién se cobró.
  assert.doesNotMatch(tickets(dir)[1], /Reimpresión/);
  await closeSaved(page, saved);

  // Con la impresora apagada pasa lo mismo.
  await api(page, 'printer.update', { printerName: OFF_PRINTER, ticketWidthMm: 80 });
  saved = await sellOne(page, 'P-000004');
  await saved.getByText(`La venta quedó guardada. ${PRINT_FAILED}`).waitFor();
  await closeSaved(page, saved);

  // Ninguna venta se repitió por los fallos de la impresora.
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n, 4);
});

test('Reimprimir ticket en el detalle de una venta: sin impresora, con ella y desconectada', async (t) => {
  const dir = printersDir(t);
  const { page, app } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_TEST_PRINTERS: dir } });
  await catalog(page);
  const saved = await sellOne(page, 'P-000001');
  await closeSaved(page, saved);
  const [{ id }] = (await api(page, 'sales.list', {})).rows;
  await page.evaluate((saleId) => (location.hash = `#/ventas/${saleId}`), id);
  await waitForScreen(page, `#/ventas/${id}`, 'Venta P-000001');
  const button = page.getByRole('button', { name: 'Reimprimir ticket' });

  await button.click();
  await page.locator('.toast-error', { hasText: NO_PRINTER }).waitFor();

  await api(page, 'printer.update', { printerName: TEST_PRINTER, ticketWidthMm: 58 });
  await page.locator('.toast-error button').click();
  await button.click();
  await page.locator('.toast', { hasText: 'Ticket enviado a la impresora.' }).waitFor();
  const [printed] = tickets(dir);
  assert.match(printed, /^Térmica de prueba\n58 mm\n/);
  assert.match(printed, /Venta P-000001\nFecha: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\nAtendió: Cajero\nReimpresión: /);

  // Mientras imprime, el botón no se puede volver a usar.
  await app.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('api');
    globalThis.restoreApi = () => ipcMain._invokeHandlers.set('api', original);
    ipcMain._invokeHandlers.set('api', async (event, name, args) => {
      if (name === 'tickets.print') await new Promise((resolve) => (globalThis.releasePrint = resolve));
      return original(event, name, args);
    });
  });
  await button.click();
  await page.getByRole('button', { name: 'Imprimiendo...' }).waitFor();
  await page.getByRole('button', { name: 'Imprimiendo...' }).click({ force: true });
  await app.evaluate(() => {
    globalThis.releasePrint();
    globalThis.restoreApi();
  });
  await page.getByRole('button', { name: 'Reimprimir ticket' }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.toast').length >= 1);
  assert.equal(tickets(dir).length, 2);

  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  await button.click();
  await page.locator('.toast-error', { hasText: PRINT_FAILED }).waitFor();
  assert.equal(tickets(dir).length, 2);
});
