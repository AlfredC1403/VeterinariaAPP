import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, auditLog, closeSaved, errorLog, launchTemp, readDb, waitForScreen } from './helpers.js';
import { DISCONNECTED_FILE, OFF_PRINTER, TEST_PRINTER } from '../../src/main/folder-printer.js';
import { NO_PRINTER, PRINT_FAILED } from '../../src/main/tickets.js';
import { PRINTER_GONE } from '../../src/renderer/js/views/printer.js';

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

// Cambia cómo responde la app a una función: con hold el pedido espera hasta releaseApi(); con value responde eso.
// apiCalls cuenta cuántas veces llegó el pedido.
async function patchApi(app, name, { hold = false, value = null } = {}) {
  await app.evaluate(
    ({ ipcMain }, opts) => {
      globalThis.originalApi ??= ipcMain._invokeHandlers.get('api');
      const original = globalThis.originalApi;
      globalThis.apiCalls = 0;
      ipcMain._invokeHandlers.set('api', async (event, called, args) => {
        if (called !== opts.name) return original(event, called, args);
        globalThis.apiCalls += 1;
        if (opts.value) return { ok: true, value: opts.value };
        if (opts.hold) await new Promise((resolve) => (globalThis.releaseApi = resolve));
        return original(event, called, args);
      });
    },
    { name, hold, value },
  );
}

const releaseApi = (app) => app.evaluate(() => globalThis.releaseApi());
const apiCalls = (app) => app.evaluate(() => globalThis.apiCalls);
const restoreApi = (app) => app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('api', globalThis.originalApi));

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
  const longest = async () => Math.max(...(await preview.innerText()).split('\n').map((l) => l.length));
  assert.equal(await longest(), 48);
  assert.match(await preview.innerText(), /Ticket de prueba[\s\S]*Atendió +Cajero[\s\S]*TOTAL A PAGAR/);
  // El total va a doble tamaño en la vista previa, como en el papel.
  assert.equal(await preview.locator('.ticket-row--big').count(), 1);
  // La vista previa mide lo que el papel: el ancho de 48 letras, no el del panel, y cada línea ocupa un renglón.
  const size = await preview.evaluate((el) => {
    const letter = el.querySelector('.ticket-row--normal:not(:empty)');
    const probe = document.createElement('span');
    probe.textContent = 'x'.repeat(48);
    letter.append(probe);
    const cols48 = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      content: el.getBoundingClientRect().width - (el.offsetWidth - el.clientWidth) - parseFloat(getComputedStyle(el).paddingLeft) * 2,
      panel: el.parentElement.clientWidth,
      cols48,
      rule: el.querySelector('.ticket-row--rule').getBoundingClientRect().height,
      row: letter.getBoundingClientRect().height,
    };
  });
  assert.ok(Math.abs(size.content - size.cols48) < 1, JSON.stringify(size));
  // El panel cambia con el tamaño de la ventana: basta con que la vista previa no se estire hasta su borde.
  assert.ok(size.content < size.panel - 1, JSON.stringify(size));
  assert.ok(Math.abs(size.rule - size.row) < 1, JSON.stringify(size));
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

  // Un doble clic saca un solo ticket de prueba, aunque el primero termine antes del segundo clic.
  await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).dblclick();
  await page.locator('.toast', { hasText: 'Ticket de prueba enviado a la impresora.' }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(tickets(dir).length, 1);
  const [printed] = tickets(dir);
  assert.match(printed, new RegExp(`^${TEST_PRINTER}\\n58 mm\\n`));
  assert.match(printed, /Ticket de prueba/);

  // Con la impresora desconectada, el ticket de prueba avisa qué revisar.
  await page.waitForTimeout(1100);
  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).click();
  await page.locator('.toast-error', { hasText: PRINT_FAILED }).waitFor();
  assert.equal(tickets(dir).length, 1);

  // Si Windows ya no tiene la impresora guardada, la pantalla lo avisa y se puede cambiar solo el ancho.
  await patchApi(app, 'printer.list', { value: { printers: [{ name: OFF_PRINTER, isDefault: false }] } });
  await page.evaluate(() => (location.hash = '#/'));
  await page.getByRole('link', { name: 'Impresora' }).click();
  await waitForScreen(page, '#/impresora', 'Impresora');
  await page.locator('.form-warning', { hasText: PRINTER_GONE }).waitFor();
  await page.getByRole('button', { name: 'Cambiar impresora' }).click();
  await dialog.getByRole('combobox', { name: 'Impresora' }).filter({ hasText: TEST_PRINTER }).waitFor();
  await dialog.getByLabel('Ancho del papel (mm)').fill('80');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await page.locator('.toast', { hasText: 'Impresora guardada.' }).last().waitFor();
  await page.getByText('80 mm, 48 letras por renglón').waitFor();
  await restoreApi(app);

  // Sin impresora se elige de la lista con el teclado y se guarda como ninguna.
  await page.getByRole('button', { name: 'Cambiar impresora' }).click();
  await dialog.getByRole('combobox', { name: 'Impresora' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Sin impresora');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Sin impresora: las ventas se guardan sin imprimir ticket.').waitFor();
  assert.equal((await api(page, 'printer.get')).printerName, null);

  await page.keyboard.press('F1');
  await page.locator('main h1', { hasText: 'Configurar la impresora' }).waitFor();

  const changes = auditLog(dataDir).filter((r) => r.action === 'settings_updated');
  assert.deepEqual(
    changes.slice(-3).map((r) => JSON.parse(r.after_value)),
    [{ printerName: TEST_PRINTER, ticketWidthMm: 58 }, { ticketWidthMm: 80 }, { printerName: null }],
  );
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
  const { app, page, dataDir } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_TEST_PRINTERS: dir } });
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
  assert.match(tickets(dir)[0], /Venta +P-000002[\s\S]*TOTAL A PAGAR\n +L 3\.00/);
  await closeSaved(page, saved);

  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  saved = await sellOne(page, 'P-000003');
  await saved.getByText(`La venta quedó guardada. ${PRINT_FAILED}`).waitFor();
  const reprint = saved.getByRole('button', { name: 'Reimprimir ticket' });
  fs.rmSync(path.join(dir, DISCONNECTED_FILE));
  // Un doble clic saca un ticket y deja el foco en Cerrar, para que Enter cierre la ventana.
  await reprint.dblclick();
  await saved.getByText('Ticket enviado a la impresora.').waitFor();
  assert.equal(await reprint.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cerrar');
  await page.waitForTimeout(300);
  assert.equal(tickets(dir).length, 2);
  // Lleva la línea Reimpresión: si el primer ticket salió tarde, los dos se distinguen.
  assert.match(tickets(dir)[1], /Venta +P-000003[\s\S]*Reimpresión +\d/);
  await closeSaved(page, saved);

  // Con la impresora apagada pasa lo mismo.
  await api(page, 'printer.update', { printerName: OFF_PRINTER, ticketWidthMm: 80 });
  saved = await sellOne(page, 'P-000004');
  await saved.getByText(`La venta quedó guardada. ${PRINT_FAILED}`).waitFor();
  // Doble clic lento: el ticket sale entre los dos clics, Reimprimir se oculta, la ventana se achica y el segundo clic
  // cae afuera. Ese clic no cierra la ventana, que todavía muestra el cambio.
  await api(page, 'printer.update', { printerName: TEST_PRINTER, ticketWidthMm: 80 });
  const box = await saved.getByRole('button', { name: 'Reimprimir ticket' }).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await saved.getByText('Ticket enviado a la impresora.').waitFor();
  assert.equal(
    await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [box.x + box.width / 2, box.y + box.height / 2]),
    'modal-backdrop',
  );
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  assert.equal(await saved.isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cerrar');
  // Un clic suelto afuera la cierra y el foco vuelve a la búsqueda de Vender, como con Esc.
  await page.mouse.click(5, 5);
  await saved.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.closest('.search-box') !== null), true);

  // Si la impresión falla con la ventana ya cerrada, un aviso dice qué venta no imprimió.
  await api(page, 'printer.update', { printerName: TEST_PRINTER, ticketWidthMm: 80 });
  await patchApi(app, 'tickets.print', { hold: true });
  saved = await sellOne(page, 'P-000005');
  await saved.getByText('Imprimiendo el ticket...').waitFor();
  await closeSaved(page, saved);
  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  await releaseApi(app);
  await page
    .locator('.toast-error', {
      hasText: `Venta P-000005: ${PRINT_FAILED} El ticket se reimprime desde Ventas registradas.`,
    })
    .waitFor();
  await restoreApi(app);
  fs.rmSync(path.join(dir, DISCONNECTED_FILE));

  // Ninguna venta se repitió por los fallos de la impresora.
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n, 5);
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
  assert.match(printed, /Venta +P-000001\nFecha +\d{4}-\d{2}-\d{2} \d{2}:\d{2}\nAtendió +Cajero\nReimpresión +\d/);

  // Mientras imprime, el botón no se puede volver a usar: el pedido llega una sola vez.
  await page.waitForTimeout(1100);
  await patchApi(app, 'tickets.print', { hold: true });
  await button.click();
  await page.getByRole('button', { name: 'Imprimiendo...' }).waitFor();
  await page.getByRole('button', { name: 'Imprimiendo...' }).click({ force: true });
  await page.keyboard.press('Enter');
  await releaseApi(app);
  await page.getByRole('button', { name: 'Reimprimir ticket' }).waitFor();
  assert.equal(await apiCalls(app), 1);
  await restoreApi(app);
  assert.equal(tickets(dir).length, 2);
  // Un segundo clic justo después de que salió tampoco saca otro.
  await button.click();
  assert.equal(tickets(dir).length, 2);
  await page.waitForTimeout(1100);

  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  await button.click();
  await page.locator('.toast-error', { hasText: PRINT_FAILED }).waitFor();
  assert.equal(tickets(dir).length, 2);
});
