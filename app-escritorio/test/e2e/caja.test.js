import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';
import { closeCash, openCash, registerWithdrawal } from '../../src/main/cash.js';
import { registerSale } from '../../src/main/sales.js';
import {
  api,
  auditLog,
  closeSaved,
  fakeApiResponses,
  goTo,
  launchApp,
  launchTemp,
  prepareDataDir,
  readDb,
  signIn,
  signOut,
  tempDataDir,
  waitForScreen,
} from './helpers.js';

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

async function sellOne(page) {
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
  await page.getByLabel('Buscar producto o servicio').fill('MED-001');
  await page.locator('[role="option"]', { hasText: 'Meloxicam' }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('F8');
}

async function payCash(page) {
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: /^Venta .* guardada$/ });
  await saved.waitFor();
  await closeSaved(page, saved);
}

test('sin caja abierta, Cobrar pide abrirla con el fondo fijo y después sigue el cobro', async (t) => {
  const { page, dataDir } = await launchTemp(t, { cash: false });
  const branch = await api(page, 'settings.branch');
  await api(page, 'settings.update', { ...branch, fixedFundCents: 150050 });
  await catalog(page);

  await goTo(page, '#/inicio');
  await page.locator('.stat-tile', { hasText: 'Caja de hoy' }).getByText('Sin abrir').waitFor();

  await sellOne(page);
  const open = page.getByRole('dialog', { name: 'Abrir caja' });
  await open.waitFor();
  assert.equal(await open.getByLabel('Fondo de apertura (L)').inputValue(), '1500.50');
  await open.getByLabel('Fondo de apertura (L)').fill('');
  await open.getByRole('button', { name: 'Abrir caja' }).click();
  await open.getByText('Ingresar el fondo con que se abre la caja.').waitFor();
  await open.getByLabel('Fondo de apertura (L)').fill('1,400');
  await open.getByRole('button', { name: 'Abrir caja' }).click();
  await page.locator('.toast', { hasText: 'abierta.' }).waitFor();
  await payCash(page);

  const [session] = readDb(dataDir, 'SELECT opening_fund_cents AS fund, fixed_fund_cents AS fixed FROM cash_sessions');
  assert.deepEqual({ ...session }, { fund: 140000, fixed: 150050 });
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales WHERE cash_session_id IS NOT NULL')[0].n, 1);
  const opened = auditLog(dataDir).find((r) => r.action === 'cash_opened');
  assert.equal(JSON.parse(opened.after_value).configuredFundCents, 150050);

  await goTo(page, '#/inicio');
  const tile = page.locator('.stat-tile', { hasText: 'Efectivo esperado' });
  await tile.waitFor();
  assert.match(await tile.textContent(), /L\s*1,500\.00/);
});

test('Caja: salida con su anulación, cierre con la diferencia, reapertura al cobrar y la caja en la lista', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  await catalog(page);
  await sellOne(page);
  await payCash(page);

  await page.getByRole('link', { name: 'Caja' }).click();
  await waitForScreen(page, '#/caja', 'Caja');
  const balance = page.locator('section', { has: page.getByRole('heading', { name: 'Cuadre del efectivo' }) });
  await balance.getByText('L 100.00').first().waitFor();

  // La salida no puede pasar el efectivo esperado.
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  const withdrawal = page.getByRole('dialog', { name: 'Registrar salida para gastos' });
  await withdrawal.getByLabel('Monto (L)').fill('150');
  await withdrawal.getByLabel('Motivo').fill('Pago de agua');
  await withdrawal.getByRole('button', { name: 'Registrar salida' }).click();
  await withdrawal.getByText('La salida pasa el efectivo que debería haber en la caja (L 100.00). Revisar el monto.').waitFor();
  await withdrawal.getByLabel('Monto (L)').fill('20.50');
  await withdrawal.getByRole('button', { name: 'Registrar salida' }).click();
  await page.locator('.toast', { hasText: 'Salida registrada.' }).waitFor();
  // Al redibujar, el foco vuelve al botón que se usó y no queda en la página.
  await page.waitForFunction(() => document.activeElement?.textContent === 'Registrar salida');
  const withdrawals = page.locator('section', { has: page.getByRole('heading', { name: 'Salidas para gastos' }) });
  await withdrawals.getByText('Pago de agua').waitFor();
  await balance.getByText('L 79.50').waitFor();

  await page.getByRole('button', { name: 'Anular salida: Pago de agua' }).click();
  const voidDialog = page.getByRole('dialog', { name: 'Anular la salida' });
  await voidDialog.getByLabel('Motivo de la anulación').fill('Se pagó con tarjeta');
  await voidDialog.locator('.modal-foot').getByRole('button', { name: 'Anular salida' }).click();
  await voidDialog.locator('.modal-bar').getByRole('button', { name: 'Anular salida' }).click();
  await page.locator('.toast', { hasText: 'Salida anulada.' }).waitFor();
  await withdrawals.getByText('Anulada: Se pagó con tarjeta').waitFor();
  await balance.getByText('L 100.00').first().waitFor();

  // La diferencia aparece mientras se escribe lo contado.
  await page.getByRole('button', { name: /^Cerrar la caja del/ }).click();
  const close = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
  assert.match(await close.getAttribute('class'), /modal-sm/);
  const counted = close.getByLabel('Efectivo contado en la gaveta (L)');
  const difference = close.locator('.cash-difference');
  await counted.fill('abc');
  assert.equal(await difference.textContent(), '');
  await counted.fill('99.75');
  await close.getByText('Diferencia: Faltan L 0.25').waitFor();
  assert.match(await difference.getAttribute('class'), /is-off/);
  await close.getByLabel('Nota (opcional)').fill('Faltó cambio');
  await close.getByRole('button', { name: 'Cerrar caja' }).click();
  await page.locator('.toast', { hasText: 'Faltan L 0.25' }).waitFor();
  await page.locator('.page-head').getByText('Cerrada').waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Reabrir la caja');
  const [closing] = readDb(dataDir, 'SELECT counted_cash_cents AS counted, expected_cash_cents AS expected, note FROM cash_closings');
  assert.deepEqual({ ...closing }, { counted: 9975, expected: 10000, note: 'Faltó cambio' });

  // Con la caja cerrada, Cobrar pide reabrirla con un motivo y después sigue.
  await sellOne(page);
  const closed = page.getByRole('dialog', { name: 'La caja de hoy ya se cerró' });
  await closed.getByRole('button', { name: 'Reabrir la caja' }).click();
  const reopen = page.getByRole('dialog', { name: /^Reabrir la caja del/ });
  await reopen.getByRole('button', { name: 'Reabrir caja' }).click();
  await reopen.getByText('Escribir el motivo de la reapertura.').waitFor();
  await reopen.getByLabel('Motivo de la reapertura').fill('Llegó un cliente');
  await reopen.getByRole('button', { name: 'Reabrir caja' }).click();
  await page.locator('.toast', { hasText: 'reabierta.' }).waitFor();
  await payCash(page);
  assert.equal(readDb(dataDir, 'SELECT reason FROM cash_reopenings')[0].reason, 'Llegó un cliente');

  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByText('Motivo: Llegó un cliente').waitFor();
  await balance.getByText('L 200.00').first().waitFor();
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Cajas de cada día' }) });
  await history.getByText('1 reapertura').waitFor();
  await history.locator('tbody a').click();
  await page.getByRole('link', { name: 'Volver a Caja' }).waitFor();
  await page.locator('main h1', { hasText: 'Caja del' }).waitFor();
});

test('al entrar con la caja de ayer abierta, pide cerrarla y después abrir la de hoy', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir, { cash: false });
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  const cashier = db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get();
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  openCash(db, { ...cashier, active: true }, { id: crypto.randomUUID(), openingFundCents: 50000 }, { now: () => yesterday });
  db.close();

  const { app, page } = await launchApp(dataDir, { user: 'cajero', cash: false });
  t.after(() => app.close().catch(() => {}));
  const stale = page.getByRole('dialog', { name: 'Caja de otro día abierta' });
  await stale.waitFor();
  await stale.getByRole('button', { name: 'Cerrar esa caja' }).click();
  const close = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
  await close.getByLabel('Efectivo contado en la gaveta (L)').fill('500');
  await close.getByText('Diferencia: Cuadra').waitFor();
  assert.doesNotMatch(await close.locator('.cash-difference').getAttribute('class'), /is-off/);
  await close.getByRole('button', { name: 'Cerrar caja' }).click();
  const open = page.getByRole('dialog', { name: 'Abrir caja' });
  await open.getByLabel('Fondo de apertura (L)').fill('500');
  await open.getByRole('button', { name: 'Abrir caja' }).click();
  await page.locator('.toast', { hasText: 'abierta.' }).waitFor();
  assert.deepEqual(readDb(dataDir, 'SELECT count(*) AS n FROM cash_closings')[0].n, 1);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM cash_sessions')[0].n, 2);
});

test('con la fecha de la computadora atrasada, Caja y Cobrar lo dicen y no abren otra caja', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir, { cash: false });
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  const cashier = db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  openCash(db, { ...cashier, active: true }, { id: crypto.randomUUID(), openingFundCents: 0 }, { now: () => tomorrow });
  db.close();

  const { app, page } = await launchApp(dataDir, { user: 'cajero', cash: false });
  t.after(() => app.close().catch(() => {}));
  await catalog(page);
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.locator('.page-head').getByText('Fecha de la computadora atrasada').waitFor();
  await page
    .getByRole('alert')
    .getByText(/es anterior a la de la última caja/)
    .waitFor();
  assert.equal(await page.getByRole('button', { name: 'Abrir caja' }).count(), 0);

  await sellOne(page);
  await page.locator('.toast', { hasText: 'Revisar la fecha y la hora de la computadora.' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM cash_sessions')[0].n, 1);
});

test('Recibir abono sin caja pide abrirla y Registrar devolución con la caja cerrada pide reabrirla, y después sigue', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero', cash: false });
  const product = await catalog(page);
  const customer = await api(page, 'customers.create', { name: 'Juan Pérez', identity: null, phone: null, creditLimitCents: 100000 });
  // La deuda viene de una venta a crédito de ayer, con su caja ya cerrada: hoy la caja está sin abrir.
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  const cashier = { ...db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get(), active: true };
  const yesterday = { now: () => new Date(Date.now() - 24 * 60 * 60 * 1000) };
  openCash(db, cashier, { id: crypto.randomUUID(), openingFundCents: 0 }, yesterday);
  const { sale } = registerSale(
    db,
    cashier,
    {
      id: crypto.randomUUID(),
      lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: 2000, priceCents: 10000, discount: null }],
      totalDiscount: null,
      payments: [],
      cashReceivedCents: null,
      credit: { customerId: customer.id, overLimitAccepted: false },
    },
    yesterday,
  );
  closeCash(db, cashier, { id: crypto.randomUUID(), countedCashCents: 0, note: null }, yesterday);
  db.close();

  await goTo(page, '#/clientes');
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await page.getByRole('button', { name: 'Recibir abono: Juan Pérez' }).click();
  const open = page.getByRole('dialog', { name: 'Abrir caja' });
  await open.getByLabel('Fondo de apertura (L)').fill('0');
  await open.getByRole('button', { name: 'Abrir caja' }).click();
  await page.getByRole('dialog', { name: 'Abono de Juan Pérez' }).waitFor();
  assert.equal(await page.locator('.modal').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('.modal').waitFor({ state: 'detached' });

  await api(page, 'cash.close', { id: crypto.randomUUID(), countedCashCents: 0, note: null });
  await goTo(page, `#/ventas/${sale.id}`);
  await page.getByRole('button', { name: 'Registrar devolución' }).click();
  const closed = page.getByRole('dialog', { name: 'La caja de hoy ya se cerró' });
  await closed.getByRole('button', { name: 'Reabrir la caja' }).click();
  const reopen = page.getByRole('dialog', { name: /^Reabrir la caja del/ });
  await reopen.getByLabel('Motivo de la reapertura').fill('Volvió un cliente');
  await reopen.getByRole('button', { name: 'Reabrir caja' }).click();
  await page.getByRole('dialog', { name: /^Devolución de la venta/ }).waitFor();
  assert.equal(await page.locator('.modal').count(), 1);
  assert.equal(readDb(dataDir, 'SELECT reason FROM cash_reopenings')[0].reason, 'Volvió un cliente');
});

test('caja de otro día sin Anular salida, el superadmin sin la instrucción, y los estados de Caja e Inicio', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir, { cash: false });
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  const cashier = { ...db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get(), active: true };
  const yesterday = { now: () => new Date(Date.now() - 24 * 60 * 60 * 1000) };
  openCash(db, cashier, { id: crypto.randomUUID(), openingFundCents: 50000 }, yesterday);
  registerWithdrawal(db, cashier, { id: crypto.randomUUID(), amountCents: 1000, reason: 'Pago de agua' }, yesterday);
  db.close();

  const { app, page } = await launchApp(dataDir, { user: 'cajero', cash: false });
  t.after(() => app.close().catch(() => {}));
  await page.getByRole('dialog', { name: 'Caja de otro día abierta' }).waitFor();
  await page.keyboard.press('Escape');
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByText('Pago de agua').waitFor();
  await page.locator('.form-warning', { hasText: 'Cerrarla con el efectivo contado' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Anular salida/ }).count(), 0);

  await signOut(page, 'Cajero');
  await signIn(page, 'moises');
  await goTo(page, '#/inicio');
  await waitForScreen(page, '#/inicio', 'Inicio');
  // En 1280 px la fecha baja de línea y no se sale del recuadro.
  await page.setViewportSize({ width: 1280, height: 768 });
  const tile = page.locator('.stat-tile', { hasText: 'Caja de hoy' });
  await tile.getByText('Abierta desde el').waitFor();
  assert.ok(await tile.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByText('La cierra el cajero o el administrador con el efectivo contado.').waitFor();
  assert.equal(await page.locator('.form-warning').count(), 0);
  assert.equal(await page.locator('th', { hasText: 'Diferencia' }).getAttribute('class'), 'num');

  // Si la caja no responde, Vendido hoy se sigue viendo y Caja conserva su título.
  await fakeApiResponses(app, { 'cash.status': { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' } });
  await goTo(page, '#/inicio');
  await waitForScreen(page, '#/inicio', 'Inicio');
  await page.locator('.stat-tile', { hasText: 'Vendido hoy' }).waitFor();
  await page.locator('.dash-top .state-error').waitFor();
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await page.locator('.state-error').waitFor();
  await fakeApiResponses(app, {});

  const missing = `#/caja/${crypto.randomUUID()}`;
  await goTo(page, missing);
  await waitForScreen(page, missing, 'Caja');
  await page.getByText('No se encontró la caja.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Volver a Caja' }).count(), 1);
  assert.equal(await page.getByRole('link', { name: 'Ir a Caja' }).count(), 0);
});
