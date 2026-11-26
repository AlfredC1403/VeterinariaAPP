import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeApiResponses, launchApp } from './helpers.js';

// El buscador, el editor de pagos y la ventana Cobrar de la venta, montados solos en la ventana real de la app, como en components.test.js.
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

// Modo abierto, el de la venta a crédito y el abono: el total es un máximo y lo que falta no se marca.
async function mountOpenPayments(total) {
  await page.evaluate(async (total) => {
    const { createPaymentsEditor } = await import('app://local/js/views/payments.js');
    window.__open = { rest: (cents) => `Falta ${cents}`, over: (cents) => `Pasa ${cents}`, empty: null };
    window.__payments = createPaymentsEditor({ total, open: window.__open });
    const stage = document.getElementById('stage');
    stage.append(window.__payments.el);
    stage.addEventListener('keydown', (event) => window.__payments.handleKey(event));
    window.__payments.focus();
  }, total);
}

const status = () => page.locator('.checkout-status').innerText();
const setOpen = (open) => page.evaluate((open) => window.__payments.setOpen(open ? window.__open : null), open);

test('pagos en modo abierto: no se llena el total, acepta 0, y setOpen cambia de modo sin borrar lo escrito', async () => {
  await mountOpenPayments(40000);
  assert.equal(await amount('en efectivo').inputValue(), '');
  assert.equal(await status(), 'Falta 40000');
  assert.deepEqual(await page.evaluate(() => window.__payments.collect()), { payments: [], cashReceivedCents: null });
  // Alt+2 agrega la transferencia; el efectivo no toma lo que falta.
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('100');
  assert.equal(await amount('en efectivo').inputValue(), '');
  assert.equal(await status(), 'Falta 30000');
  // A cobro normal: el efectivo sin escribir toma lo que falta, y la transferencia queda.
  await setOpen(false);
  assert.equal(await amount('en efectivo').inputValue(), '300.00');
  assert.equal(await amount('por transferencia').inputValue(), '100');
  assert.equal(await status(), '');
  await setOpen(true);
  assert.equal(await amount('en efectivo').inputValue(), '');
  assert.equal(await amount('por transferencia').inputValue(), '100');
  // Lo escrito a mano en el efectivo se conserva al cambiar de modo.
  await page.keyboard.press('Alt+1');
  await page.keyboard.type('50');
  await setOpen(false);
  assert.equal(await amount('en efectivo').inputValue(), '50');
  assert.equal(await status(), 'Faltan L 250.00 para completar el total.');
  await setOpen(true);
  // Alt+3 lleva a la tarjeta; pasar el máximo se avisa y no se manda.
  await page.keyboard.press('Alt+3');
  assert.equal(
    await page.evaluate(() => document.activeElement.closest('.field').querySelector('.field-label').textContent),
    'Monto con tarjeta (L)',
  );
  await page.keyboard.type('300');
  assert.equal(await status(), 'Pasa 5000');
  assert.equal(await page.evaluate(() => window.__payments.collect()), null);
  // Sin nada escrito, volver al cobro normal llena el total como al abrir.
  for (const method of ['con tarjeta', 'por transferencia', 'en efectivo']) await amount(method).fill('');
  await setOpen(false);
  assert.equal(await amount('en efectivo').inputValue(), '400.00');
  assert.deepEqual(pageErrors, []);
});

test('pagos del abono: una fila vacía no estorba si otra tiene monto, pero sí la que tiene efectivo recibido', async () => {
  await page.evaluate(async () => {
    const { createPaymentsEditor } = await import('app://local/js/views/payments.js');
    const open = { rest: (cents) => `Falta ${cents}`, over: (cents) => `Pasa ${cents}`, empty: 'Ingresar el monto del abono.' };
    window.__payments = createPaymentsEditor({ total: 40000, open, ignoreEmptyRows: true });
    document.getElementById('stage').append(window.__payments.el);
  });
  // Todas vacías: se pide el monto, como sin la opción.
  assert.equal(await page.evaluate(() => window.__payments.collect()), null);
  await page.getByText('Ingresar el monto del abono.').waitFor();
  await page.evaluate(() => window.__payments.focusMethod('card'));
  await page.keyboard.type('100');
  assert.deepEqual(await page.evaluate(() => window.__payments.collect()), {
    payments: [{ method: 'card', amountCents: 10000 }],
    cashReceivedCents: null,
  });
  assert.equal(await page.getByText('Ingresar el monto del abono.').count(), 0);
  // Con efectivo recibido escrito, la fila del efectivo cuenta y necesita su monto.
  await page.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('50');
  assert.equal(await page.evaluate(() => window.__payments.collect()), null);
  await page.locator('.pay-row').first().getByText('Ingresar el monto o quitar este método.').waitFor();
  assert.deepEqual(pageErrors, []);
});

async function mountCheckout(total) {
  await page.evaluate(async (total) => {
    const { openCheckout } = await import('app://local/js/views/checkout.js');
    const { ApiError } = await import('app://local/js/api.js');
    window.__ApiError = ApiError;
    window.__sent = [];
    window.__sendError = null;
    window.__done = null;
    openCheckout({
      total,
      send: async (values) => {
        window.__sent.push(values);
        if (window.__sendError) throw window.__sendError;
        return { sale: { id: 1 } };
      },
      done: (sale) => (window.__done = sale),
      fail: () => {},
      isLineError: () => false,
    });
  }, total);
}

test('cobro a crédito: avisos de la búsqueda, Alt+4 sin perder montos, la casilla del límite y Enter para confirmar', async () => {
  const carla = await page.evaluate(
    async () =>
      (await window.api.call('customers.create', { name: 'Carla Ruiz', identity: null, phone: null, creditLimitCents: 10000 })).value,
  );
  await mountCheckout(40000);
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  // Sin crédito no queda ningún texto suelto, como "null", debajo de Pagos.
  assert.doesNotMatch(await checkout.innerText(), /null|undefined/);
  await checkout.getByRole('heading', { name: 'Pagos' }).waitFor();
  assert.equal(await amount('en efectivo').inputValue(), '400.00');

  await page.keyboard.press('Alt+4');
  await checkout.getByRole('heading', { name: 'Pagado en el momento' }).waitFor();
  assert.equal(await amount('en efectivo').inputValue(), '');
  // Enter con la búsqueda vacía avisa que falta el cliente; una búsqueda sin resultados dice qué revisar.
  await page.keyboard.press('Enter');
  await checkout.getByText('Elegir el cliente de la búsqueda, por su nombre o identidad.').waitFor();
  await page.keyboard.type('zzz');
  await checkout.getByText('Ningún cliente activo coincide. Revisar el nombre o la identidad.').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.type('carla');
  await checkout.locator('.search-option', { hasText: 'Carla Ruiz' }).waitFor();
  await page.keyboard.press('Enter');
  // El Enter que elige al cliente no confirma el cobro.
  assert.deepEqual(await page.evaluate(() => window.__sent), []);
  const warning = checkout.locator('.form-warning');
  await warning.getByText('Con esta venta, Carla Ruiz quedaría debiendo L 400.00 y su límite es L 100.00.', { exact: false }).waitFor();

  // Quitar y volver a marcar el crédito conserva lo escrito.
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('100');
  await page.keyboard.press('Alt+4');
  assert.equal(await amount('por transferencia').inputValue(), '100');
  assert.equal(await amount('en efectivo').inputValue(), '300.00');
  assert.equal(await warning.isVisible(), false);
  await page.keyboard.press('Alt+4');
  assert.equal(await amount('por transferencia').inputValue(), '100');
  assert.equal(await amount('en efectivo').inputValue(), '');
  await checkout.getByText('Queda a crédito: L 300.00.').waitFor();

  // La casilla aceptada se desmarca si cambia lo que queda a crédito.
  const accept = checkout.getByRole('checkbox', { name: 'Vender a crédito aunque pase el límite' });
  await accept.focus();
  await page.keyboard.press('Space');
  assert.equal(await accept.getAttribute('aria-checked'), 'true');
  await page.keyboard.press('Alt+1');
  await page.keyboard.type('50');
  await checkout.getByText('Queda a crédito: L 250.00.').waitFor();
  assert.equal(await accept.getAttribute('aria-checked'), 'false');

  // La capa de datos rechaza por el límite y el cliente no se puede volver a leer: el aviso queda bajo el cliente.
  const serverMessage = 'Con esta venta, Carla Ruiz quedaría debiendo L 900.00 y su límite es L 100.00.';
  await page.evaluate((message) => {
    window.__sendError = new window.__ApiError(message, { code: 'credit_over_limit', field: 'customerId' });
  }, serverMessage);
  await fakeApiResponses(app, { 'customers.get': { ok: false, message: 'No se pudo leer el cliente.' } });
  await accept.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await checkout.locator('.field-error', { hasText: serverMessage }).waitFor();
  await fakeApiResponses(app, {});

  // Con la casilla marcada, Enter sobre ella confirma.
  await page.evaluate(() => (window.__sendError = null));
  await accept.focus();
  await page.keyboard.press('Enter');
  await checkout.waitFor({ state: 'detached' });
  const sent = await page.evaluate(() => window.__sent);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], {
    payments: [
      { method: 'cash', amountCents: 5000 },
      { method: 'transfer', amountCents: 10000 },
    ],
    cashReceivedCents: null,
    credit: { customerId: carla.id, overLimitAccepted: true },
  });
  await page.waitForFunction(() => window.__done?.id === 1);
  assert.deepEqual(pageErrors, []);
});
