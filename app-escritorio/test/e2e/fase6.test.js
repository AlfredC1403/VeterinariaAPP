import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, closeSaved, goTo, launchTemp, readDb, waitForScreen } from './helpers.js';
import { formatMoney } from '../../src/renderer/js/shared/format.js';

// Lo que esta prueba no repite: la lista y el límite vacíos, el abono que pasa el saldo o va solo por transferencia, la
// anulación del abono y los avisos del cobro y de la devolución están en credito.test.js; los permisos, los reintentos y
// el saldo en 20 pasos, en test/integration/credit.test.js.

// Compras a crédito menos abonos, devoluciones y anulaciones, contado de las tablas y sin las vistas (plan, Fase 6).
function balanceFromTables(dataDir, customerId) {
  const one = (sql) => readDb(dataDir, sql, customerId)[0].n;
  return (
    one('SELECT coalesce(sum(credit_cents), 0) AS n FROM sale_credits WHERE customer_id = ?') -
    one('SELECT coalesce(sum(amount_cents), 0) AS n FROM credit_payments WHERE customer_id = ?') +
    one(
      `SELECT coalesce(sum(p.amount_cents), 0) AS n FROM credit_payments p JOIN credit_payment_voids v ON v.payment_id = p.id
       WHERE p.customer_id = ?`,
    ) -
    one(
      'SELECT coalesce(sum(sc.credit_cents), 0) AS n FROM sale_credits sc JOIN sale_voids v ON v.sale_id = sc.sale_id WHERE sc.customer_id = ?',
    ) -
    one('SELECT coalesce(sum(credit_cents), 0) AS n FROM sale_return_credits WHERE customer_id = ?')
  );
}

// El saldo que muestran la lista y la página del cliente tiene que ser el de las tablas, y el esperado.
async function checkBalance(page, dataDir, customer, expectedCents) {
  assert.equal(balanceFromTables(dataDir, customer.id), expectedCents);
  const shown = expectedCents < 0 ? `${formatMoney(-expectedCents)} a favor` : formatMoney(expectedCents);
  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.locator('tbody tr', { hasText: customer.name }).getByText(shown, { exact: true }).waitFor();
  await goTo(page, `#/clientes/${customer.id}`);
  await waitForScreen(page, `#/clientes/${customer.id}`, customer.name);
  const facts = page.locator('.facts').first();
  assert.equal(await facts.locator('dt').first().innerText(), expectedCents < 0 ? 'A favor' : 'Debe');
  assert.equal(await facts.locator('dd').first().innerText(), formatMoney(Math.abs(expectedCents)));
}

// Arma en Vender una venta del producto con el teclado y abre Cobrar con el cliente elegido.
async function sellOnCredit(page, units, totalText, customerSearch, customerName) {
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.keyboard.type('melo');
  await page.locator('.search-option', { hasText: 'Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  await page.keyboard.press('F4');
  await page.keyboard.type(String(units));
  await page.locator('.sale-summary .sale-total', { hasText: totalText }).waitFor();
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('Alt+4');
  await page.keyboard.type(customerSearch);
  await checkout.locator('.search-option', { hasText: customerName }).waitFor();
  await page.keyboard.press('Enter');
  await checkout.locator('.facts', { hasText: customerName }).waitFor();
  return checkout;
}

test('Fase 6 de punta a punta: cliente con límite, venta con parte pagada, aviso del límite, abono mixto y anulación', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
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

  // El cliente se crea en Clientes con crédito, con límite de L 1,000. F1 abre la ayuda de la pantalla.
  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/clientes-con-credito', 'Ayuda: Clientes con crédito');
  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.locator('.page-head').getByRole('button', { name: 'Nuevo cliente' }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo cliente' });
  await form.getByLabel('Nombre', { exact: true }).fill('María Gómez');
  await form.getByLabel('Número de identidad (opcional)').fill('0801-1985-54321');
  await form.getByLabel('Límite de crédito (L)').fill('1000');
  await form.getByRole('button', { name: 'Crear cliente' }).click();
  await page.locator('.toast', { hasText: 'Cliente creado.' }).waitFor();
  // Con la ventana angosta (pantalla de 1024 de ancho, como en el CI de Windows) la columna Límite se esconde, pero sigue en la fila.
  await page.locator('tbody tr', { hasText: 'María Gómez' }).getByText('L 1,000.00').waitFor({ state: 'attached' });
  const [row] = readDb(dataDir, 'SELECT id, name, credit_limit_cents AS limitCents FROM customers');
  assert.equal(row.limitCents, 100000);
  const maria = { id: row.id, name: row.name };
  await checkBalance(page, dataDir, maria, 0);

  // Venta de L 1,200 con L 500 pagados en efectivo: quedan L 700, que no pasan el límite, y no hay aviso.
  let checkout = await sellOnCredit(page, 12, 'L 1,200.00', '0801198554', 'María Gómez');
  // Con los L 1,200 enteros a crédito avisa; al pagar L 500 el aviso queda en la página, oculto.
  await checkout.getByText('quedaría debiendo L 1,200.00', { exact: false }).waitFor();
  await page.keyboard.press('Alt+1');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('500');
  await checkout.getByText('Queda a crédito: L 700.00.').waitFor();
  assert.equal(await checkout.getByText('quedaría debiendo', { exact: false }).isVisible(), false);
  assert.equal(await checkout.getByText('Vender a crédito aunque pase el límite').isVisible(), false);
  await page.keyboard.press('Enter');
  let saved = page.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.getByText('A crédito de María Gómez').waitFor();
  await closeSaved(page, saved);
  assert.deepEqual(readDb(dataDir, 'SELECT method, amount_cents AS amount FROM sale_payments'), [{ method: 'cash', amount: 50000 }]);
  await checkBalance(page, dataDir, maria, 70000);

  // Una segunda venta de L 400, toda a crédito, deja L 1,100 y pasa el límite: sale el aviso y quien vende decide.
  checkout = await sellOnCredit(page, 4, 'L 400.00', 'maría', 'María Gómez');
  await checkout.getByText('Queda a crédito: L 400.00.').waitFor();
  await checkout
    .getByText('Con esta venta, María Gómez quedaría debiendo L 1,100.00 y su límite es L 1,000.00.', { exact: false })
    .waitFor();
  // Sin la casilla no se guarda y el foco va a la casilla: Espacio la marca y Enter confirma.
  await page.keyboard.press('Enter');
  await checkout.getByText('Marcar la casilla para vender pasando el límite, o pagar más en el momento.').waitFor();
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n, 1);
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  saved = page.getByRole('dialog', { name: 'Venta P-000002 guardada' });
  await saved.getByText('A crédito de María Gómez').waitFor();
  await closeSaved(page, saved);
  assert.deepEqual(readDb(dataDir, 'SELECT credit_cents AS credit, over_limit AS over FROM sale_credits ORDER BY rowid'), [
    { credit: 70000, over: 0 },
    { credit: 40000, over: 1 },
  ]);
  await checkBalance(page, dataDir, maria, 110000);
  await page.locator('.facts', { hasText: 'Pasa el límite por' }).getByText('L 100.00').waitFor();

  // Abono mixto desde la página del cliente: L 300 por transferencia y L 150.25 en efectivo con L 200 recibidos.
  await page.getByRole('button', { name: 'Recibir abono' }).click();
  const payment = page.getByRole('dialog', { name: 'Abono de María Gómez' });
  await payment.waitFor();
  await page.keyboard.press('Alt+2');
  await page.keyboard.type('300');
  await page.keyboard.press('Alt+1');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('150.25');
  await page.keyboard.press('Tab');
  await page.keyboard.type('200');
  await payment.getByText('Queda debiendo L 649.75.').waitFor();
  await payment.locator('.sale-change', { hasText: 'L 49.75' }).waitFor();
  await payment.getByRole('button', { name: 'Registrar abono' }).click();
  await page.locator('.toast', { hasText: 'Abono P-A-000001 registrado.' }).waitFor();
  assert.deepEqual(readDb(dataDir, 'SELECT method, amount_cents AS amount FROM credit_payment_methods ORDER BY method'), [
    { method: 'cash', amount: 15025 },
    { method: 'transfer', amount: 30000 },
  ]);
  assert.deepEqual(readDb(dataDir, 'SELECT cash_received_cents AS received, change_cents AS change FROM credit_payments'), [
    { received: 20000, change: 4975 },
  ]);
  await checkBalance(page, dataDir, maria, 64975);

  // Anular la segunda venta desde Ventas registradas baja lo que se fió en ella.
  await goTo(page, '#/ventas');
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await page.locator('tbody tr', { hasText: 'P-000002' }).getByText('A crédito: María Gómez').waitFor();
  await page.getByRole('link', { name: 'P-000002' }).click();
  await page.getByRole('heading', { name: 'Venta P-000002' }).waitFor();
  await page.getByRole('button', { name: 'Anular venta' }).click();
  const voidForm = page.getByRole('dialog', { name: 'Anular la venta P-000002' });
  await voidForm.getByText('El saldo de María Gómez baja L 400.00.', { exact: false }).waitFor();
  await voidForm.getByLabel('Motivo de la anulación').fill('El cliente no se llevó el producto');
  await voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular venta' }).click();
  await voidForm.locator('.modal-bar').getByRole('button', { name: 'Anular venta' }).click();
  await page.locator('.toast', { hasText: 'Venta P-000002 anulada.' }).waitFor();
  await checkBalance(page, dataDir, maria, 24975);

  // El historial cuenta lo mismo: el saldo después del último movimiento es el de las tablas.
  const history = page.locator('tbody tr');
  await history.first().getByText('Venta anulada').waitFor();
  assert.equal(await history.count(), 4);
  assert.ok((await history.first().innerText()).includes(formatMoney(balanceFromTables(dataDir, maria.id))));

  // Las páginas y las guías de la fase están en el índice de la ayuda.
  await goTo(page, '#/ayuda');
  await waitForScreen(page, '#/ayuda', 'Ayuda');
  const pages = await page.locator('#help-results li').allTextContents();
  for (const title of ['Clientes con crédito', 'Vender a crédito', 'Recibir un abono']) {
    assert.ok(pages.includes(title), `falta la página ${title}`);
  }
  const guides = await page.locator('#help-guides li').allTextContents();
  assert.ok(guides.includes('Vender a crédito') && guides.includes('Recibir un abono'), guides.join(', '));
  await page.locator('#help-guides').getByRole('link', { name: 'Vender a crédito' }).click();
  await waitForScreen(page, '#/ayuda/guia-vender-a-credito', 'Guía: Vender a crédito');
  await page.getByRole('link', { name: 'Ventana Cobrar, a crédito' }).click();
  await waitForScreen(page, '#/ayuda/vender-a-credito', 'Ayuda: Vender a crédito');
  await goTo(page, '#/ayuda/guia-recibir-un-abono');
  await waitForScreen(page, '#/ayuda/guia-recibir-un-abono', 'Guía: Recibir un abono');
  await page.getByRole('link', { name: 'Ventana del abono e historial del cliente' }).click();
  await waitForScreen(page, '#/ayuda/recibir-un-abono', 'Ayuda: Recibir un abono');
});
