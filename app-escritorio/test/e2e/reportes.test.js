import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { api, errorLog, goTo, launchTemp, PASSWORDS, signIn, signOut, waitForScreen } from './helpers.js';
import { todayLocal } from '../../src/renderer/js/shared/format.js';
import { futureDay, monthLabel, RANGE_ORDER } from '../../src/renderer/js/shared/reports.js';

// Los totales de cada reporte, calculados a mano con un conjunto fijo de datos, están en
// test/integration/reports.test.js; aquí se recorre la pantalla como la usa el cajero.

const uuid = () => crypto.randomUUID();
const fieldError = (page, label) =>
  page.getByLabel(label, { exact: true }).evaluate((input) => input.closest('.field').querySelector('.field-error').textContent);
const panel = (page, title) => page.locator('section.panel', { has: page.getByRole('heading', { name: title, exact: true }) });
const summaryValue = (page, label) =>
  page
    .locator('.report-summary div', { has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd')
    .textContent();

// Un producto, una venta con el producto y la consulta, y 27 salidas para gastos, hechos por el cajero desde la ventana.
async function seed(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 350,
    priceCents: 1250,
  });
  await api(page, 'inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 20000, unitCostCents: 350 });
  const consulta = await api(page, 'services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 });
  await api(page, 'sales.create', {
    id: uuid(),
    lines: [
      { itemId: product.id, saleUnitId: null, quantityMilli: 2000, priceCents: 1250, discount: null },
      { itemId: consulta.id, saleUnitId: null, quantityMilli: 1000, priceCents: 30000, discount: null },
    ],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 32500 }],
    cashReceivedCents: null,
  });
  for (let i = 1; i <= 27; i += 1) await api(page, 'cash.withdraw', { id: uuid(), amountCents: 100, reason: `Gasto ${i}` });
}

test('el cajero abre varios reportes, cambia el periodo, pagina y abre la ayuda con F1', async (t) => {
  const { app, page, dataDir } = await launchTemp(t, { user: 'cajero' });
  await seed(page);
  const today = todayLocal();

  await page.locator('.nav a[data-nav="reportes"]').click();
  await waitForScreen(page, '#/reportes', 'Reportes');
  assert.equal(await page.locator('.report-link').count(), 11);
  assert.deepEqual(await page.locator('.report-groups h2').allTextContents(), ['Ventas y caja', 'Inventario']);

  // Ventas de hoy: productos y servicios por separado.
  await page.getByRole('link', { name: 'Ventas', exact: true }).click();
  await waitForScreen(page, '#/reportes/ventas', 'Ventas');
  await panel(page, 'Productos').locator('tbody tr').first().waitFor();
  assert.equal(await summaryValue(page, 'Total vendido'), 'L 325.00');
  assert.equal(await summaryValue(page, 'Productos'), 'L 25.00');
  assert.equal(await summaryValue(page, 'Servicios'), 'L 300.00');
  // El código y la cantidad van debajo del nombre, para que las cifras quepan a 1024 px.
  assert.deepEqual(await panel(page, 'Productos').locator('tbody tr td').allInnerTexts(), [
    'Meloxicam 15 mg\nMED-001\nCantidad: 2 pastillas',
    'L 25.00',
    'L 0.00',
    'L 25.00',
  ]);
  assert.equal(await panel(page, 'Productos').locator('tfoot th').textContent(), 'Total');
  assert.equal(await panel(page, 'Ventas anuladas').locator('.report-empty').textContent(), 'Ninguna venta de este periodo está anulada.');
  assert.equal(await page.locator('main .page-head p[aria-live]').textContent(), `Periodo: ${today}`);

  // Por mes, con las flechas del grupo de opciones.
  await page.getByRole('radio', { name: 'Por día' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('combobox', { name: 'Mes' }).waitFor();
  assert.equal(await page.getByLabel('Fecha', { exact: true }).isVisible(), false);
  const month = today.slice(0, 7);
  await page.waitForFunction(
    (label) => document.querySelector('main .page-head p[aria-live]')?.textContent.startsWith(label),
    `Periodo: ${monthLabel(month)}`,
  );
  assert.equal(await summaryValue(page, 'Total vendido'), 'L 325.00');

  // Rango al revés: el aviso va junto a Hasta, el reporte pide corregir el periodo y la línea del periodo se vacía.
  await page.keyboard.press('ArrowRight');
  await page.getByLabel('Hasta', { exact: true }).fill('2020-01-01');
  await page.getByLabel('Hasta', { exact: true }).press('Tab');
  await page.getByText('Corregir el periodo para ver el reporte.').waitFor();
  assert.equal(await fieldError(page, 'Hasta'), RANGE_ORDER);
  assert.equal(await page.locator('main .page-head p[aria-live]').textContent(), '');
  await page.getByLabel('Desde', { exact: true }).fill('2019-12-01');
  await page.getByLabel('Desde', { exact: true }).press('Tab');
  await panel(page, 'Productos').locator('.report-empty').waitFor();
  assert.equal(await fieldError(page, 'Hasta'), '');
  assert.equal(await summaryValue(page, 'Total vendido'), 'L 0.00');
  assert.equal(await panel(page, 'Productos').locator('.report-empty').textContent(), 'No se vendieron productos en este periodo.');

  // Un día que todavía no pasó se rechaza junto al campo.
  await page.getByLabel('Hasta', { exact: true }).fill('2099-01-01');
  await page.getByLabel('Hasta', { exact: true }).press('Tab');
  await page.getByText('Corregir el periodo para ver el reporte.').waitFor();
  assert.equal(await fieldError(page, 'Hasta'), futureDay(today));
  await page.getByLabel('Hasta', { exact: true }).fill(today);
  await page.getByLabel('Hasta', { exact: true }).press('Tab');
  await panel(page, 'Productos').locator('tbody tr').first().waitFor();
  assert.equal(await page.locator('main .page-head p[aria-live]').textContent(), `Periodo: 2019-12-01 a ${today}`);

  // F1 abre la ayuda del reporte abierto.
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reporte-ventas', 'Ayuda: Ventas');
  await page.getByRole('button', { name: 'Volver' }).click();
  await waitForScreen(page, '#/reportes/ventas', 'Ventas');
  // Al volver conserva el rango.
  assert.equal(await page.getByLabel('Desde', { exact: true }).inputValue(), '2019-12-01');

  // A 1024 x 768 las tablas de Cierre de caja caben sin desplazarse de lado.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 768));
  await goTo(page, '#/reportes/cierre-de-caja');
  await waitForScreen(page, '#/reportes/cierre-de-caja', 'Cierre de caja');
  await panel(page, 'Cajas').locator('tbody tr').first().waitFor();
  assert.deepEqual(await page.locator('.table-wrap').evaluateAll((wraps) => wraps.map((w) => w.scrollWidth - w.clientWidth)), [0, 0]);

  // Salidas de caja: 27 filas en páginas de 25, con el total de todas.
  await goTo(page, '#/reportes/salidas-de-caja');
  await waitForScreen(page, '#/reportes/salidas-de-caja', 'Salidas de caja');
  const salidas = panel(page, 'Salidas para gastos');
  await salidas.locator('tbody tr').first().waitFor();
  assert.equal(await salidas.locator('tbody tr').count(), 25);
  assert.equal(await salidas.locator('tfoot td').nth(3).textContent(), 'L 27.00');
  assert.equal(
    await salidas
      .locator('thead th')
      .first()
      .evaluate((th) => getComputedStyle(th).position),
    'sticky',
  );
  await salidas.getByRole('button', { name: 'Siguiente' }).click();
  await salidas.getByText('Página 2 de 2').waitFor();
  assert.deepEqual(await salidas.locator('tbody tr td:nth-child(3)').allTextContents(), ['Gasto 26', 'Gasto 27']);
  // La paginación devuelve el foco en el cuadro siguiente al dibujo (requestAnimationFrame).
  await page.waitForFunction(() => document.activeElement?.textContent === 'Anterior');
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reporte-salidas-de-caja', 'Ayuda: Salidas de caja');
  await page.getByRole('button', { name: 'Volver' }).click();
  await salidas.getByText('Página 2 de 2').waitFor();

  // Inventario no pide periodo: dice a qué hora se calculó.
  await goTo(page, '#/reportes/inventario');
  await waitForScreen(page, '#/reportes/inventario', 'Inventario');
  await panel(page, 'Existencias').locator('tbody tr').first().waitFor();
  assert.equal(await page.getByRole('radiogroup').count(), 0);
  // Sin periodo no queda el texto "null" entre el encabezado y el reporte.
  assert.deepEqual(
    await page.evaluate(() => [...document.querySelector('main').childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent)),
    [],
  );
  assert.match(await page.locator('main .page-head p[aria-live]').textContent(), new RegExp(`^Al ${today} \\d{2}:\\d{2}$`));
  assert.equal(await summaryValue(page, 'Valor de la mercadería'), 'L 63.00');
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reporte-inventario', 'Ayuda: Inventario');

  // Por acabarse tampoco pide periodo ni deja el texto "null".
  await goTo(page, '#/reportes/por-acabarse');
  await waitForScreen(page, '#/reportes/por-acabarse', 'Por acabarse');
  await page.locator('main .page-head p[aria-live]').waitFor();
  assert.equal(await page.getByRole('radiogroup').count(), 0);
  assert.deepEqual(
    await page.evaluate(() => [...document.querySelector('main').childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent)),
    [],
  );

  // Una dirección que no es un reporte lo dice y abre la ayuda de Reportes.
  await goTo(page, '#/reportes/no-existe');
  await page.getByText('Ese reporte no existe. Volver a Reportes y elegir uno de la lista.').waitFor();
  await page.keyboard.press('F1');
  await waitForScreen(page, '#/ayuda/reportes', 'Ayuda: Reportes');
  assert.deepEqual(errorLog(dataDir), []);
});

test('el administrador y el superadmin ven los reportes; sin sesión o sin cambiar la clave, no', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'administrador' });
  await page.locator('.nav a[data-nav="reportes"]').waitFor();
  await goTo(page, '#/reportes/ganancia');
  await waitForScreen(page, '#/reportes/ganancia', 'Ganancia');
  await panel(page, 'Productos').locator('.report-empty').waitFor();
  await signOut(page, 'Administrador');

  // Sin sesión la capa de datos lo rechaza aunque se pida directo.
  const denied = (args) => page.evaluate((a) => window.api.call('reports.get', a), args);
  assert.equal((await denied({ key: 'inventario' })).message, 'Iniciar sesión para seguir.');

  await signIn(page, 'moises', PASSWORDS.moises);
  await page.locator('.nav a[data-nav="reportes"]').click();
  await waitForScreen(page, '#/reportes', 'Reportes');
  await signOut(page, 'Superadmin');

  // El cajero con la clave restablecida tiene que cambiarla antes: ni la pantalla ni la capa de datos le dan reportes.
  await signIn(page, 'administrador');
  const cashier = await api(page, 'users.list', {});
  const cajero = cashier.rows.find((u) => u.username === 'cajero');
  await api(page, 'users.resetPassword', { id: cajero.id, password: 'clave-temporal-1' });
  await signOut(page, 'Administrador');
  await page.getByLabel('Usuario', { exact: true }).fill('cajero');
  await page.getByLabel('Clave', { exact: true }).fill('clave-temporal-1');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await waitForScreen(page, '#/cambiar-clave', 'Cambiar la clave');
  await goTo(page, '#/reportes');
  await waitForScreen(page, '#/cambiar-clave', 'Cambiar la clave');
  assert.equal(await page.locator('.nav a[data-nav="reportes"]').count(), 0);
  assert.equal((await denied({ key: 'inventario' })).message, 'Cambiar la clave antes de seguir.');
  assert.deepEqual(errorLog(dataDir), []);
});
