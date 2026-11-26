import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, launchTemp, readDb, waitForScreen } from './helpers.js';

const saleCount = (dataDir) => readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n;

const goTo = (page, hash) => page.evaluate((h) => (location.hash = h), hash);
const balanceOf = (dataDir, customerId) =>
  readDb(dataDir, 'SELECT coalesce(sum(amount_cents), 0) AS b FROM customer_movements WHERE customer_id = ?', customerId)[0].b;

async function catalog(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 10000,
  });
  await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: product.id, quantityMilli: 100000, unitCostCents: 100 });
  return product;
}

test('Clientes con crédito: crear cliente, vender a crédito con aviso de límite, abono mixto y anulación', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  const product = await catalog(page);

  // Crear el cliente desde la pantalla, con el aviso del límite vacío primero.
  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.getByText('Todavía no hay clientes con crédito.', { exact: false }).waitFor();
  await page.locator('.page-head').getByRole('button', { name: 'Nuevo cliente' }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo cliente' });
  await form.getByLabel('Nombre', { exact: true }).fill('Juan Pérez');
  await form.getByLabel('Número de identidad (opcional)').fill('0801-1990-12345');
  await form.getByRole('button', { name: 'Crear cliente' }).click();
  await form.getByText('Ingresar el límite de crédito.').waitFor();
  await form.getByLabel('Límite de crédito (L)').fill('1,000');
  await form.getByRole('button', { name: 'Crear cliente' }).click();
  await page.locator('.toast', { hasText: 'Cliente creado.' }).waitFor();
  await page.locator('tbody tr', { hasText: 'Juan Pérez' }).getByText('L 1,000.00').waitFor();
  const [customer] = readDb(dataDir, 'SELECT id FROM customers');

  // Ya debe L 700: una venta de L 400 a crédito pasa el límite.
  await api(page, 'sales.create', {
    id: crypto.randomUUID(),
    lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: 12000, priceCents: 10000, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 50000 }],
    cashReceivedCents: null,
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  assert.equal(balanceOf(dataDir, customer.id), 70000);

  // La venta se hace con el teclado: Alt+4 marca Vender a crédito en la ventana Cobrar.
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('F4');
  await page.keyboard.type('4');
  await page.locator('.sale-summary .sale-total', { hasText: 'L 400.00' }).waitFor();
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('Alt+4');
  await page.keyboard.type('0801199');
  await checkout.locator('.search-option', { hasText: 'Juan Pérez' }).waitFor();
  await page.keyboard.press('Enter');
  await checkout.getByText('Queda a crédito: L 400.00.').waitFor();
  await checkout
    .getByText('Con esta venta, Juan Pérez quedaría debiendo L 1,100.00 y su límite es L 1,000.00.', { exact: false })
    .waitFor();
  // Sin marcar la casilla del límite no se guarda. El foco queda en la casilla: Espacio la marca y Enter confirma.
  await page.keyboard.press('Enter');
  await checkout.getByText('Marcar la casilla para vender pasando el límite, o pagar más en el momento.').waitFor();
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000002 guardada' });
  await saved.getByText('A crédito de Juan Pérez').waitFor();
  await closeSaved(saved);
  assert.equal(balanceOf(dataDir, customer.id), 110000);
  assert.deepEqual(readDb(dataDir, 'SELECT over_limit FROM sale_credits ORDER BY rowid'), [{ over_limit: 0 }, { over_limit: 1 }]);

  // Abono mixto desde la página del cliente: L 100 por transferencia y L 50.50 en efectivo con L 100 recibidos.
  await goTo(page, `#/clientes/${customer.id}`);
  await waitForScreen(page, `#/clientes/${customer.id}`, 'Juan Pérez');
  await page.locator('.facts', { hasText: 'Pasa el límite por' }).getByText('L 100.00').waitFor();
  await page.getByRole('button', { name: 'Recibir abono' }).click();
  const payment = page.getByRole('dialog', { name: 'Abono de Juan Pérez' });
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('100');
  await page.keyboard.press('Alt+1');
  await page.keyboard.type('5000');
  await payment.getByText('El abono pasa el saldo por L 4,000.00. Escribir un monto menor.').first().waitFor();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('50.50');
  await payment.getByRole('textbox', { name: 'Efectivo recibido (L)' }).fill('100');
  await payment.getByText('Queda debiendo L 949.50.').waitFor();
  await payment.locator('.sale-change', { hasText: 'L 49.50' }).waitFor();
  await payment.getByRole('button', { name: 'Registrar abono' }).click();
  await page.locator('.toast', { hasText: 'Abono P-A-000001 registrado.' }).waitFor();
  assert.equal(balanceOf(dataDir, customer.id), 94950);
  await page.locator('tbody tr', { hasText: 'P-A-000001' }).getByText('Efectivo L 50.50, Transferencia L 100.00').waitFor();

  // Anular el abono pide motivo y confirmación; el saldo vuelve a subir.
  await page.getByRole('button', { name: 'Anular abono: P-A-000001' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular el abono P-A-000001' });
  await voidForm.getByLabel('Motivo de la anulación').fill('Se registró dos veces');
  await voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular abono' }).click();
  await voidForm.locator('.modal-bar').getByRole('button', { name: 'Anular abono' }).click();
  await page.locator('.toast', { hasText: 'Abono P-A-000001 anulado.' }).waitFor();
  assert.equal(balanceOf(dataDir, customer.id), 110000);
  await page.locator('tbody tr', { hasText: 'Abono anulado' }).getByText('Motivo: Se registró dos veces').waitFor();

  // Ventas registradas dice a quién se fió, y el detalle lleva al cliente.
  await goTo(page, '#/ventas');
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.locator('tbody tr', { hasText: 'P-000002' }).getByText('A crédito: Juan Pérez').waitFor();
  await page.getByRole('link', { name: 'P-000002' }).click();
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await page.locator('.facts', { hasText: 'A crédito' }).getByText('Se pasó al vender').waitFor();
  await page.getByRole('link', { name: 'Juan Pérez' }).click();
  await waitForScreen(page, `#/clientes/${customer.id}`, 'Juan Pérez');

  // En la ayuda del cobro, "Ver la página Vender a crédito" lleva a esa página.
  await goTo(page, '#/ayuda/cobrar-y-pago-mixto');
  await waitForScreen(page, '#/ayuda/cobrar-y-pago-mixto', 'Ayuda: Cobrar y pago mixto');
  await page.locator('.help').getByRole('link', { name: 'Vender a crédito' }).click();
  await waitForScreen(page, '#/ayuda/vender-a-credito', 'Ayuda: Vender a crédito');
});

async function closeSaved(saved) {
  // La ventana de la venta guardada no hace caso a un clic en los primeros instantes: se repite hasta que cierra.
  for (let tries = 0; tries < 30 && (await saved.count()); tries += 1) {
    await saved.locator('.modal-foot').getByRole('button', { name: 'Cerrar' }).click();
    await saved.waitFor({ state: 'detached', timeout: 100 }).catch(() => {});
  }
}

const creditSale = (page, product, customerId, units) =>
  api(page, 'sales.create', {
    id: crypto.randomUUID(),
    lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: units * 1000, priceCents: 10000, discount: null }],
    totalDiscount: null,
    payments: [],
    cashReceivedCents: null,
    credit: { customerId, overLimitAccepted: false },
  });
const pay = (page, customerId, amountCents) =>
  api(page, 'credit.pay', { id: crypto.randomUUID(), customerId, payments: [{ method: 'cash', amountCents }], cashReceivedCents: null });

test('Venta a crédito: estado, devolución antes y después de un abono, anulación, saldo a favor y avisos del cobro', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  const product = await catalog(page);
  const juan = await api(page, 'customers.create', { name: 'Juan Pérez', identity: null, phone: null, creditLimitCents: 100000 });
  const ana = await api(page, 'customers.create', { name: 'Ana López', identity: null, phone: null, creditLimitCents: 50000 });
  await creditSale(page, product, juan.id, 4);

  // La venta fiada no dice Pagada, ni en la lista ni en el detalle.
  await goTo(page, '#/ventas');
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.locator('tbody tr', { hasText: 'P-000001' }).locator('.chip', { hasText: 'A crédito' }).waitFor();
  await page.getByRole('link', { name: 'P-000001' }).click();
  await page.getByRole('heading', { name: 'Venta P-000001' }).waitFor();
  assert.equal(await page.locator('.page-head .chip').innerText(), 'A crédito');
  // Las dos acciones no quedan pegadas.
  const [returnBox, voidBox] = await Promise.all(
    ['Registrar devolución', 'Anular venta'].map((name) => page.locator('.actions-row').getByRole('button', { name }).boundingBox()),
  );
  assert.ok(voidBox.x - (returnBox.x + returnBox.width) >= 4);

  // Antes de abonar, lo devuelto baja el saldo; con la cantidad borrada no se muestra el reparto.
  await page.getByRole('button', { name: 'Registrar devolución' }).click();
  let returnForm = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
  const qty = returnForm.getByRole('textbox', { name: 'Cantidad a devolver de Meloxicam 15 mg' });
  await qty.fill('1');
  await returnForm.getByText('L 100.00 bajan el saldo de Juan Pérez y L 0.00 se entregan en efectivo.').waitFor();
  await qty.fill('');
  await page.waitForFunction(() => !document.querySelector('.modal-body')?.textContent.includes('bajan el saldo'));
  await qty.fill('1');
  await returnForm.getByLabel('Motivo de la devolución').fill('Venía dañado');
  await returnForm.getByRole('button', { name: 'Registrar devolución' }).click();
  await page.getByText('Bajó el saldo de Juan Pérez en L 100.00.').waitFor();
  assert.equal(balanceOf(dataDir, juan.id), 30000);

  // Después de un abono que deja L 50, solo esos L 50 bajan el saldo y el resto se entrega en efectivo.
  await pay(page, juan.id, 25000);
  await goTo(page, '#/ventas');
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.getByRole('link', { name: 'P-000001' }).click();
  await page.getByRole('heading', { name: 'Venta P-000001' }).waitFor();
  await page.getByRole('button', { name: 'Registrar devolución' }).click();
  returnForm = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
  await returnForm.getByRole('textbox', { name: 'Cantidad a devolver de Meloxicam 15 mg' }).fill('1');
  await returnForm.getByText('L 50.00 bajan el saldo de Juan Pérez y L 50.00 se entregan en efectivo.').waitFor();
  await returnForm.getByLabel('Motivo de la devolución').fill('No lo usó');
  await returnForm.getByRole('button', { name: 'Registrar devolución' }).click();
  await page.getByText('Bajó el saldo de Juan Pérez en L 50.00.').waitFor();
  assert.equal(balanceOf(dataDir, juan.id), 0);

  // Anular una venta a crédito ya abonada deja el saldo a favor.
  await creditSale(page, product, juan.id, 2);
  await pay(page, juan.id, 20000);
  await goTo(page, '#/ventas');
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.getByRole('link', { name: 'P-000002' }).click();
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await page.getByRole('button', { name: 'Anular venta' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular la venta P-000002' });
  await voidForm.getByText('El saldo de Juan Pérez baja L 200.00.', { exact: false }).waitFor();
  await voidForm.getByLabel('Motivo de la anulación').fill('Se cobró dos veces');
  await voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular venta' }).click();
  await voidForm.locator('.modal-bar').getByRole('button', { name: 'Anular venta' }).click();
  await page.locator('.page-head .chip', { hasText: 'Anulada' }).waitFor();
  assert.equal(balanceOf(dataDir, juan.id), -20000);

  // La lista dice "a favor", y el filtro Saldo sin nadie que deba lo avisa.
  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.locator('tbody tr', { hasText: 'Juan Pérez' }).getByText('L 200.00 a favor').waitFor();
  await page.getByRole('combobox', { name: 'Saldo' }).click();
  await page.getByRole('option', { name: 'Con saldo pendiente' }).click();
  await page.getByText('Ningún cliente coincide con los filtros.').waitFor();
  await page.getByRole('combobox', { name: 'Saldo' }).click();
  await page.getByRole('option', { name: 'Con y sin saldo' }).click();

  // La página del cliente: saldo a favor sin "Debe", montos con su signo y 25 por página. Cambiar datos guarda.
  await page.getByRole('link', { name: 'Juan Pérez' }).click();
  await waitForScreen(page, `#/clientes/${juan.id}`, 'Juan Pérez');
  await page.locator('.facts', { hasText: 'A favor' }).getByText('L 200.00').first().waitFor();
  await page.locator('.facts').getByText('L 1,200.00').waitFor();
  assert.equal(await page.locator('.facts dt', { hasText: 'Debe' }).count(), 0);
  await page.locator('tbody tr', { hasText: 'Compra a crédito' }).filter({ hasText: '+L 200.00' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Registros por página' }).innerText(), '25');
  assert.equal((await page.locator('main').innerText()).includes('-L 0.00'), false);
  await page.getByRole('button', { name: 'Cambiar datos' }).click();
  const edit = page.getByRole('dialog', { name: 'Cambiar datos del cliente' });
  await edit.getByLabel('Teléfono (opcional)').fill('9876-5432');
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await page.locator('.toast', { hasText: 'Cliente guardado.' }).waitFor();
  await page.locator('.page-head').getByText('9876-5432').waitFor();

  // En el cobro, la búsqueda muestra el saldo a favor sin "Debe".
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('Alt+4');
  await page.keyboard.type('juan');
  await checkout.locator('.search-option', { hasText: 'Juan Pérez' }).getByText('L 200.00 a favor').waitFor();
  await page.keyboard.press('Enter');
  await checkout.locator('.facts', { hasText: 'Saldo ahora' }).getByText('L 200.00 a favor').waitFor();

  // Con todo pagado y el crédito marcado, el aviso sale al escribir y no se guarda nada.
  await page.keyboard.press('Alt+1');
  await page.keyboard.type('100');
  const nothing = 'Lo pagado cubre todo el total y no queda nada a crédito. Quitar Vender a crédito o bajar lo pagado.';
  await checkout.locator('.checkout-status', { hasText: nothing }).waitFor();
  await page.keyboard.press('Enter');
  await checkout.locator('.field-error', { hasText: nothing }).waitFor();
  assert.equal(saleCount(dataDir), 2);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await checkout.getByText('Queda a crédito: L 100.00.').waitFor();

  // Si el cliente se desactiva con la ventana abierta, el aviso dice qué hacer y Cambiar cliente vuelve a la búsqueda.
  await api(page, 'customers.setActive', { id: juan.id, active: false });
  await page.keyboard.press('Enter');
  await checkout
    .getByText('El cliente Juan Pérez está desactivado y ya no compra a crédito. Activarlo en Clientes con crédito o elegir otro cliente.')
    .waitFor();
  await checkout.getByRole('button', { name: 'Cambiar cliente' }).click();
  await page.keyboard.type('juan');
  await checkout.getByText('Ningún cliente activo coincide. Revisar el nombre o la identidad.').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.type('ana');
  await checkout.locator('.search-option', { hasText: 'Ana López' }).getByText('Debe L 0.00').waitFor();
  await page.keyboard.press('Enter');
  await checkout.locator('.facts', { hasText: 'Ana López' }).waitFor();

  // El límite bajó en otra sesión: la capa de datos lo rechaza, la ventana vuelve a leer al cliente y pide decidir.
  await api(page, 'customers.update', { id: ana.id, name: 'Ana López', identity: null, phone: null, creditLimitCents: 5000 });
  await page.keyboard.press('Enter');
  await checkout.getByText('Marcar la casilla para vender pasando el límite, o pagar más en el momento.').waitFor();
  await checkout.getByText('Con esta venta, Ana López quedaría debiendo L 100.00 y su límite es L 50.00.', { exact: false }).waitFor();
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000003 guardada' });
  await saved.getByText('A crédito de Ana López').waitFor();
  await closeSaved(saved);
  assert.equal(balanceOf(dataDir, ana.id), 10000);
  assert.deepEqual(readDb(dataDir, 'SELECT over_limit FROM sale_credits WHERE customer_id = ?', ana.id), [{ over_limit: 1 }]);
});
