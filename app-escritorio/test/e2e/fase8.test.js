import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { api, auditLog, closeSaved, goTo, launchTemp, readDb, waitForScreen } from './helpers.js';
import { DISCONNECTED_FILE, TEST_PRINTER } from '../../src/main/folder-printer.js';
import { PRINT_FAILED } from '../../src/main/tickets.js';

// Lo que esta prueba no repite: el ancho fuera de rango, la impresora apagada, el botón mientras imprime, el fallo con la
// ventana ya cerrada y el doble clic están en ticket.test.js; los 7 tipos de venta comparados con su referencia a 80 y
// a 58 mm, en test/integration/tickets.test.js; la impresión real, en test/printer con la impresora virtual de Windows.

const tickets = (dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('ticket-'))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));

// La impresora de prueba escribe el nombre y el ancho en los dos primeros renglones; el resto es el ticket.
function ticketBody(text, cols) {
  const [printer, width, ...lines] = text.replace(/\n$/, '').split('\n');
  assert.equal(printer, TEST_PRINTER);
  assert.equal(width, `${cols === 32 ? 58 : 80} mm`);
  for (const line of lines) assert.ok(line.length <= cols, `renglón de ${line.length} letras: "${line}"`);
  return lines.join('\n');
}

async function sellOneWithKeyboard(page, code) {
  await goTo(page, '#/vender');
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

async function waitForTickets(dir, count) {
  for (let i = 0; i < 50 && tickets(dir).length < count; i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal(tickets(dir).length, count);
}

// El aviso de la reimpresión anterior puede seguir a la vista, así que se espera el archivo del ticket nuevo.
async function reprintFromDetail(page, dir, saleId, code, count) {
  // Volver a la misma dirección no redibuja el detalle; pasar por Vender sí.
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await goTo(page, `#/ventas/${saleId}`);
  await waitForScreen(page, `#/ventas/${saleId}`, `Venta ${code}`);
  await page.getByRole('button', { name: 'Reimprimir ticket' }).click();
  await waitForTickets(dir, count);
}

test('Fase 8 de punta a punta: el cajero elige la impresora, cobra con ticket, reimprime un crédito y una anulada, y la venta no se pierde si la impresora falla', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-tickets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { page, dataDir } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_TEST_PRINTERS: dir } });

  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const item = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 150,
    priceCents: 300,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: item.id, quantityMilli: 30000, unitCostCents: 150 });

  // Sin impresora, la primera venta se guarda sin intentar imprimir.
  let saved = await sellOneWithKeyboard(page, 'P-000001');
  assert.equal(await saved.locator('.ticket-status').textContent(), '');
  await closeSaved(page, saved);
  assert.equal(tickets(dir).length, 0);

  // El cajero elige la impresora y el papel de 58 mm con el teclado, desde el menú Administración.
  await page.getByRole('link', { name: 'Impresora' }).click();
  await waitForScreen(page, '#/impresora', 'Impresora');
  await page.getByRole('button', { name: 'Cambiar impresora' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cambiar impresora' });
  await dialog.getByLabel('Ancho del papel (mm)').fill('58');
  await dialog.getByRole('combobox', { name: 'Impresora' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: new RegExp(TEST_PRINTER) }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await page.locator('.toast', { hasText: 'Impresora guardada.' }).waitFor();
  await page.getByText('58 mm, 32 letras por renglón').waitFor();
  await page.getByRole('button', { name: 'Imprimir ticket de prueba' }).click();
  await page.locator('.toast', { hasText: 'Ticket de prueba enviado a la impresora.' }).waitFor();
  assert.match(ticketBody(tickets(dir)[0], 32), /Ticket de prueba[\s\S]*Atendió +Cajero/);
  const change = auditLog(dataDir)
    .filter((r) => r.action === 'settings_updated')
    .at(-1);
  assert.equal(change.username, 'cajero');
  assert.deepEqual(JSON.parse(change.after_value), { printerName: TEST_PRINTER, ticketWidthMm: 58 });

  // Al cobrar, el ticket sale solo.
  saved = await sellOneWithKeyboard(page, 'P-000002');
  await saved.locator('.ticket-status', { hasText: 'Ticket enviado a la impresora.' }).waitFor();
  await closeSaved(page, saved);
  const cash = ticketBody(tickets(dir)[1], 32);
  assert.match(cash, /Venta +P-000002\nFecha +\d{4}-\d{2}-\d{2} \d{2}:\d{2}\nAtendió +Cajero\n/);
  assert.match(cash, /\n1 +Meloxicam 15 mg +L 3\.00\n +1 pastilla x L 3\.00\n/);
  assert.match(cash, /TOTAL A PAGAR\n +L 3\.00\n-+\n\nFORMA DE PAGO\n-+\nEfectivo +L 3\.00\n/);
  assert.doesNotMatch(cash, /recibido|Cambio/);
  assert.doesNotMatch(cash, /ISV|Impuesto|Reimpresión/);

  // Una venta a crédito con una parte pagada, reimpresa desde su detalle.
  const customer = await api(page, 'customers.create', { name: 'Juan Pérez', identity: null, phone: null, creditLimitCents: 100000 });
  const { sale: credit } = await api(page, 'sales.create', {
    id: crypto.randomUUID(),
    lines: [{ itemId: item.id, saleUnitId: null, quantityMilli: 4000, priceCents: 300, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 500 }],
    cashReceivedCents: null,
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  await reprintFromDetail(page, dir, credit.id, 'P-000003', 3);
  const reprinted = ticketBody(tickets(dir)[2], 32);
  assert.match(reprinted, /Venta +P-000003\n[\s\S]*Reimpresión +\d{4}-\d{2}-\d{2} \d{2}:\d{2}\n/);
  assert.match(
    reprinted,
    /Cliente +Juan Pérez\n[\s\S]*TOTAL A PAGAR\n +L 12\.00\n[\s\S]*CRÉDITO\n-+\nPagado al vender +L 5\.00\nFue a crédito +L 7\.00\n/,
  );

  // Anulada, la reimpresión lo dice arriba y al pie, y la deuda ya no aparece como vigente.
  await api(page, 'sales.void', { id: crypto.randomUUID(), saleId: credit.id, reason: 'El cliente no se llevó el producto' });
  await reprintFromDetail(page, dir, credit.id, 'P-000003', 4);
  const voided = ticketBody(tickets(dir)[3], 32);
  assert.match(voided, /VENTA ANULADA/);
  assert.match(voided, /Crédito anulado +L 7\.00\n/);
  assert.match(voided, /Ticket sin valor, venta anulada\.$/);
  assert.doesNotMatch(voided, /Queda a crédito|Gracias por la compra/);

  // La impresora se desconecta: la venta queda guardada y se reimprime desde la misma ventana al reconectarla.
  fs.writeFileSync(path.join(dir, DISCONNECTED_FILE), '');
  saved = await sellOneWithKeyboard(page, 'P-000004');
  await saved.getByText(`La venta quedó guardada. ${PRINT_FAILED}`).waitFor();
  assert.equal(tickets(dir).length, 4);
  fs.rmSync(path.join(dir, DISCONNECTED_FILE));
  await saved.getByRole('button', { name: 'Reimprimir ticket' }).click();
  await saved.locator('.ticket-status', { hasText: 'Ticket enviado a la impresora.' }).waitFor();
  await closeSaved(page, saved);
  assert.match(ticketBody(tickets(dir)[4], 32), /Venta +P-000004\n[\s\S]*Reimpresión +\d/);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n, 4);

  // F1 en Impresora y las páginas y la guía de la fase en el índice de la ayuda.
  await goTo(page, '#/impresora');
  await waitForScreen(page, '#/impresora', 'Impresora');
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/configurar-la-impresora', 'Ayuda: Configurar la impresora');
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const pages = await page.locator('#help-results li').allTextContents();
  for (const title of ['Ticket de venta', 'Reimprimir un ticket', 'Configurar la impresora']) {
    assert.ok(pages.includes(title), `falta la página ${title}`);
  }
  await page.locator('#help-guides').getByRole('link', { name: 'Hacer una venta' }).click();
  await waitForScreen(page, '#/ayuda/guia-hacer-una-venta', 'Guía: Hacer una venta');
  await page.getByRole('link', { name: 'Ticket de venta' }).click();
  await waitForScreen(page, '#/ayuda/ticket-de-venta', 'Ayuda: Ticket de venta');
});
