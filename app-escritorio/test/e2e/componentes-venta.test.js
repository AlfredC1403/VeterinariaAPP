import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp } from './helpers.js';

// El buscador y el editor de pagos de la venta, montados solos en la ventana real de la app, como en components.test.js.
let app;
let page;
let dataDir;
const pageErrors = [];

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-e2e-'));
  ({ app, page } = await launchApp(dataDir));
  page.on('pageerror', (error) => pageErrors.push(error.message));
});

after(async () => {
  await app?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await page.evaluate(() => {
    window.__picked = [];
    const stage = document.createElement('div');
    stage.id = 'stage';
    document.querySelector('main').replaceChildren(stage);
  });
});

// search tarda delayMs en responder; "falla" da error y "nada" no encuentra nada.
async function mountSearch(delayMs = 0) {
  await page.evaluate(async (delayMs) => {
    const { createSearchBox } = await import('app://local/js/ui/search-box.js');
    const all = ['Meloxicam A', 'Meloxicam B', 'Meloxicam C'].map((label, i) => ({ value: i + 1, label, detail: `MED-00${i + 1}` }));
    const box = createSearchBox({
      placeholder: 'Nombre o código',
      search: async (text) => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (text === 'falla') throw new Error('base ocupada');
        return text === 'nada' ? [] : all;
      },
      onPick: (option) => window.__picked.push(option.label),
    });
    box.input.setAttribute('aria-label', 'Buscar');
    document.getElementById('stage').append(box.el);
    box.focus();
  }, delayMs);
}

const picked = () => page.evaluate(() => window.__picked);

test('buscador: las flechas marcan otro resultado y Enter agrega el marcado, no el primero', async () => {
  await mountSearch();
  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam C' }).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.search-option[aria-selected="true"] .search-name').innerText(), 'Meloxicam C MED-003');
  await page.keyboard.press('Enter');
  assert.deepEqual(await picked(), ['Meloxicam C']);
  // Al elegir, el texto se borra y la lista se cierra.
  assert.equal(await page.getByRole('combobox', { name: 'Buscar' }).inputValue(), '');
  assert.equal(await page.locator('.search-list').isHidden(), true);
});

test('buscador: Enter antes de que llegue la búsqueda agrega el primero, también con la búsqueda ya en camino', async () => {
  await mountSearch(300);
  await page.keyboard.type('melo');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__picked.length === 1);
  // Pasado el retraso la búsqueda ya salió: Enter la espera.
  await page.keyboard.type('melo');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__picked.length === 2);
  assert.deepEqual(await picked(), ['Meloxicam A', 'Meloxicam A']);
});

test('buscador: el aviso de nada encontrado o de la falla va fuera de la lista, y Esc borra lo escrito', async () => {
  await mountSearch();
  await page.keyboard.type('nada');
  const note = page.locator('.search-empty', { hasText: 'Nada coincide. Revisar el nombre o el código.' });
  await note.waitFor();
  assert.equal(await note.getAttribute('aria-live'), 'polite');
  assert.equal(await page.locator('[role="listbox"] .search-empty').count(), 0);
  assert.equal(await page.locator('[role="listbox"] > :not([role="option"])').count(), 0);
  await page.keyboard.press('Enter');
  assert.deepEqual(await picked(), []);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('combobox', { name: 'Buscar' }).inputValue(), '');
  assert.equal(await note.count(), 0);
  await page.keyboard.type('falla');
  await page.locator('.search-empty', { hasText: 'No se pudo buscar. Escribir de nuevo para reintentar.' }).waitFor();
  await page.keyboard.press('Escape');
});

async function mountPayments(total) {
  await page.evaluate(async (total) => {
    const { createPaymentsEditor } = await import('app://local/js/views/payments.js');
    window.__payments = createPaymentsEditor({ total });
    document.getElementById('stage').append(window.__payments.el);
    window.__payments.focus();
  }, total);
}

const amount = (method) => page.getByRole('textbox', { name: `Monto ${method} (L)` });

test('pagos: cada monto nombra su método, el efectivo toma lo que falta y collect devuelve los pagos', async () => {
  await mountPayments(1500);
  await page.evaluate(() => window.__payments.focusMethod('transfer'));
  await page.keyboard.type('10.50');
  assert.equal(await amount('en efectivo').inputValue(), '4.50');
  assert.equal(await page.getByRole('button', { name: 'Quitar método transferencia' }).isVisible(), true);
  assert.equal(await page.getByRole('combobox', { name: 'Método del pago 2' }).innerText(), 'Transferencia');
  assert.deepEqual(await page.evaluate(() => window.__payments.collect()), {
    payments: [
      { method: 'cash', amountCents: 450 },
      { method: 'transfer', amountCents: 1050 },
    ],
    cashReceivedCents: null,
  });
  // Un aviso de la capa de datos sobre el segundo pago va junto a su monto, con el foco ahí.
  assert.equal(
    await page.evaluate(() => window.__payments.showError({ field: 'payments.1.amountCents', message: 'Revisar este monto.' })),
    true,
  );
  await page.locator('.pay-row').nth(1).getByText('Revisar este monto.').waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement.closest('.field').querySelector('.field-label').textContent),
    'Monto por transferencia (L)',
  );
  assert.equal(await page.evaluate(() => window.__payments.showError({ field: 'lines.0.itemId', message: 'x' })), false);
});

test('pagos: el efectivo recibido que no alcanza se avisa mientras se escribe, y con lo suficiente aparece el cambio', async () => {
  await mountPayments(1500);
  const received = page.getByRole('textbox', { name: 'Efectivo recibido (L)' });
  await received.fill('10');
  await page.getByText('El efectivo recibido no alcanza: faltan L 5.00.').waitFor();
  assert.equal(await page.evaluate(() => window.__payments.collect()), null);
  await received.fill('20');
  assert.equal(await page.getByText('El efectivo recibido no alcanza').count(), 0);
  await page.locator('.sale-change', { hasText: 'L 5.00' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__payments.collect()), {
    payments: [{ method: 'cash', amountCents: 1500 }],
    cashReceivedCents: 2000,
  });
  // Montos que no suman el total se marcan en el primero.
  await amount('en efectivo').fill('14');
  assert.equal(await page.evaluate(() => window.__payments.collect()), null);
  await page.locator('.pay-row').first().getByText('Faltan L 1.00 para completar el total.').first().waitFor();
  assert.deepEqual(pageErrors, []);
});
