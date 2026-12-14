import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { api, closeSaved, goTo, launchTemp, readDb, signOut, waitForScreen } from './helpers.js';
import { HELP_GUIDES } from '../../src/renderer/js/help/pages.js';
import { TOURS } from '../../src/renderer/js/help/tours.js';

// Lo que esta prueba no repite: el orden de los pasos, la posición del globo y los atajos están en
// test/unit/tour.test.js. Las tareas mismas (cobro, abono, cierre) ya tienen su prueba en las fases 4 a 7.

const uuid = () => crypto.randomUUID();
const next = (page) => page.keyboard.press('Alt+ArrowRight');

// Espera a que el globo muestre el paso n. expected: un locator, y el recuadro tiene que rodearlo; false, y el globo
// avisa que lo señalado no está; sin expected, solo que el recuadro aparece.
async function atStep(page, n, total, expected) {
  const found = expected !== false;
  await page.waitForFunction(
    ([label, found]) => {
      const tour = document.querySelector('.tour');
      const ring = document.querySelector('.tour-ring');
      if (tour?.querySelector('.tour-progress')?.textContent !== label) return false;
      const note = tour.querySelector('.tour-note');
      return found ? tour.dataset.target === 'found' && !ring.hidden && note.hidden : !tour.dataset.target && ring.hidden && !note.hidden;
    },
    [`Paso ${n} de ${total}`, found],
    { timeout: 5000 },
  );
  if (expected) await ringOn(page, expected);
}

// El recuadro rodea al elemento entero. Puede tardar un cuadro en acomodarse después de un cambio en la pantalla, y
// mientras la pantalla se redibuja el elemento puede no existir todavía: boundingBox da null y se vuelve a mirar.
async function ringOn(page, locator) {
  for (let i = 0; i < 20; i += 1) {
    const box = await locator.boundingBox();
    const ring = await page.locator('.tour-ring').boundingBox();
    if (
      box &&
      ring &&
      box.x >= ring.x &&
      box.y >= ring.y &&
      box.x + box.width <= ring.x + ring.width &&
      box.y + box.height <= ring.y + ring.height
    )
      return;
    await page.waitForTimeout(50);
  }
  assert.fail('el recuadro no rodea al elemento');
}

// Empieza el recorrido de la guía con el teclado: foco en el botón y Enter.
async function startWithKeyboard(page, guideKey) {
  await goTo(page, `#/ayuda/${guideKey}`);
  const start = page.getByRole('button', { name: 'Empezar el recorrido guiado' });
  await start.focus();
  await page.keyboard.press('Enter');
  await atStep(page, 1, TOURS[guideKey].steps.length, page.locator(`.sidebar ${TOURS[guideKey].steps[0].target.css}`));
}

async function finish(page) {
  await next(page);
  await page.locator('.tour').waitFor({ state: 'detached' });
  await page.locator('.toast', { hasText: 'Recorrido terminado.' }).first().waitFor();
}

async function seed(page) {
  const category = await api(page, 'categories.create', { name: 'Medicinas' });
  const unit = await api(page, 'units.create', { name: 'pastilla' });
  const product = await api(page, 'products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: true,
    costCents: 300,
    priceCents: 1000,
  });
  await api(page, 'inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 20000, unitCostCents: 300, expiresOn: '2099-01-01' });
  const customer = await api(page, 'customers.create', { name: 'Juan Pérez', identity: null, phone: null, creditLimitCents: 100000 });
  return { product, customer };
}

const stockOf = (dataDir, itemId) =>
  readDb(
    dataDir,
    'SELECT coalesce(sum(m.qty_milli), 0) AS total FROM inventory_movements m JOIN lots l ON l.id = m.lot_id WHERE l.item_id = ?',
    itemId,
  )[0].total;

async function addToSale(page, text, name) {
  await page.keyboard.type(text);
  await page.locator('.search-option', { hasText: name }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: `Cantidad de ${name}` }).waitFor();
}

test('Fase 11 de punta a punta con el teclado: los siete recorridos mientras se hace cada tarea de verdad', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  const { product } = await seed(page);

  // Hacer una venta: 3 pastillas en efectivo, con L 50.00 recibidos.
  await startWithKeyboard(page, 'guia-hacer-una-venta');
  await next(page);
  await waitForScreen(page, '#/vender', 'Vender');
  const search = page.getByRole('combobox', { name: /Buscar producto o servicio/ });
  await atStep(page, 2, 9, page.locator('.field', { has: search }));
  await page.getByRole('combobox', { name: /Buscar producto o servicio/ }).focus();
  await addToSale(page, 'melo', 'Meloxicam 15 mg');
  await next(page);
  await atStep(page, 3, 9, page.locator('table.sale-lines'));
  await page.keyboard.press('F4');
  await page.keyboard.type('3');
  await next(page);
  await atStep(page, 4, 9, page.getByRole('button', { name: 'Descuento al total (F6)' }));
  await next(page);
  await atStep(page, 5, 9, page.getByRole('button', { name: 'Cobrar (F8)' }));
  await next(page);
  // La ventana Cobrar todavía no está abierta: el globo lo dice y espera.
  await atStep(page, 6, 9, false);
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await atStep(page, 6, 9, checkout.getByLabel('Efectivo recibido (L)'));
  await checkout.getByLabel('Efectivo recibido (L)').focus();
  await page.keyboard.type('50');
  await next(page);
  await atStep(page, 7, 9, checkout.getByRole('button', { name: 'Agregar otro método' }));
  await next(page);
  await atStep(page, 8, 9, checkout.getByRole('button', { name: 'Confirmar cobro' }));
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.waitFor();
  await next(page);
  await atStep(page, 9, 9, saved.locator('.checkout-total', { hasText: 'Cambio' }));
  await finish(page);
  await closeSaved(page, saved);
  assert.deepEqual(readDb(dataDir, 'SELECT code, total_cents AS total, change_cents AS change FROM sales'), [
    { code: 'P-000001', total: 3000, change: 2000 },
  ]);

  // Vender a crédito: 2 pastillas a Juan Pérez, sin pagar nada ahora.
  await startWithKeyboard(page, 'guia-vender-a-credito');
  await next(page);
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await atStep(page, 2, 9, page.getByRole('button', { name: 'Nuevo cliente' }));
  await next(page);
  await waitForScreen(page, '#/vender', 'Vender');
  await atStep(page, 3, 9, page.locator('.field', { has: search }));
  await page.getByRole('combobox', { name: /Buscar producto o servicio/ }).focus();
  await addToSale(page, 'melo', 'Meloxicam 15 mg');
  await page.keyboard.press('F4');
  await page.keyboard.type('2');
  await next(page);
  await atStep(page, 4, 9, page.getByRole('button', { name: 'Cobrar (F8)' }));
  await page.keyboard.press('F8');
  const creditCheckout = page.getByRole('dialog', { name: 'Cobrar' });
  await creditCheckout.waitFor();
  await next(page);
  await atStep(page, 5, 9, creditCheckout.getByRole('checkbox', { name: 'Vender a crédito', exact: true }));
  await next(page);
  await atStep(page, 6, 9, false);
  await page.keyboard.press('Alt+4');
  await atStep(page, 6, 9, creditCheckout.locator('.field', { hasText: 'Cliente' }));
  await page.keyboard.type('Juan');
  await creditCheckout.locator('.search-option', { hasText: 'Juan Pérez' }).waitFor();
  await page.keyboard.press('Enter');
  await creditCheckout.locator('.facts', { hasText: 'Juan Pérez' }).waitFor();
  // Con el cliente elegido, el campo se oculta y el recuadro pasa a sus datos.
  await atStep(page, 6, 9, creditCheckout.locator('.facts'));
  await next(page);
  await atStep(page, 7, 9, creditCheckout.locator('.pay-row').first());
  // L 20.00 no pasa el límite de L 1,000.00: la casilla del límite no aparece.
  await next(page);
  await atStep(page, 8, 9, false);
  await next(page);
  await atStep(page, 9, 9, creditCheckout.getByRole('button', { name: 'Confirmar cobro' }));
  await creditCheckout.getByRole('button', { name: 'Confirmar cobro' }).focus();
  await page.keyboard.press('Enter');
  const creditSaved = page.getByRole('dialog', { name: 'Venta P-000002 guardada' });
  await creditSaved.waitFor();
  await finish(page);
  await closeSaved(page, creditSaved);

  // Recibir un abono de L 5.00.
  await startWithKeyboard(page, 'guia-recibir-un-abono');
  await next(page);
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await atStep(page, 2, 8, page.getByLabel('Buscar por nombre o identidad'));
  await next(page);
  await atStep(page, 3, 8, page.locator('main th', { hasText: /^Debe/ }).first());
  await next(page);
  await atStep(page, 4, 8, page.getByRole('link', { name: 'Juan Pérez' }));
  await page.getByRole('link', { name: 'Juan Pérez' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Juan Pérez');
  await next(page);
  await atStep(page, 5, 8, page.getByRole('button', { name: 'Recibir abono' }));
  await page.getByRole('button', { name: 'Recibir abono' }).focus();
  await page.keyboard.press('Enter');
  const payment = page.getByRole('dialog', { name: 'Abono de Juan Pérez' });
  await payment.waitFor();
  await next(page);
  await atStep(page, 6, 8, payment.locator('.pay-row').first());
  await page.keyboard.type('5');
  await next(page);
  await atStep(page, 7, 8, payment.getByRole('button', { name: 'Registrar abono' }));
  await page.keyboard.press('Enter');
  await payment.waitFor({ state: 'detached' });
  await next(page);
  await atStep(page, 8, 8, page.locator('main th', { hasText: /^Saldo/ }).first());
  await finish(page);
  assert.deepEqual(readDb(dataDir, 'SELECT amount_cents AS amount FROM credit_payments'), [{ amount: 500 }]);

  // Registrar una devolución de 1 pastilla de la venta P-000001.
  await startWithKeyboard(page, 'guia-registrar-una-devolucion');
  await next(page);
  await waitForScreen(page, '#/ventas', 'Ventas registradas');
  await atStep(page, 2, 10, page.locator('.field', { has: page.getByLabel('Buscar por número') }));
  await page.getByLabel('Buscar por número').focus();
  await page.keyboard.type('P-000001');
  await page.locator('tbody tr').filter({ hasText: 'P-000002' }).waitFor({ state: 'detached' });
  await next(page);
  await atStep(page, 3, 10, page.locator('.field', { hasText: 'Fecha' }).first());
  await next(page);
  await atStep(page, 4, 10, page.getByRole('link', { name: 'P-000001' }));
  await page.getByRole('link', { name: 'P-000001' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Venta P-000001');
  await next(page);
  await atStep(page, 5, 10, page.locator('main table').first());
  await next(page);
  await atStep(page, 6, 10, page.getByRole('button', { name: 'Registrar devolución' }));
  await page.getByRole('button', { name: 'Registrar devolución' }).focus();
  await page.keyboard.press('Enter');
  const refund = page.getByRole('dialog', { name: 'Devolución de la venta P-000001' });
  await refund.waitFor();
  await next(page);
  await atStep(page, 7, 10, refund.locator('table'));
  await refund.getByLabel('Cantidad a devolver de Meloxicam 15 mg').focus();
  await page.keyboard.type('1');
  await next(page);
  await atStep(page, 8, 10, refund.locator('.field', { has: page.getByLabel('Motivo de la devolución') }));
  await refund.getByLabel('Motivo de la devolución').focus();
  await page.keyboard.type('Le sobró una');
  await next(page);
  await atStep(page, 9, 10, refund.getByRole('button', { name: 'Registrar devolución' }));
  await page.keyboard.press('Enter');
  await refund.waitFor({ state: 'detached' });
  // Con una devolución, la venta ya no se anula: el paso dice cuándo aparece el botón.
  await next(page);
  await atStep(page, 10, 10, false);
  await finish(page);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sale_returns')[0].n, 1);

  // Registrar mercadería: 10 pastillas que vencen en 2099-06-01.
  const before = stockOf(dataDir, product.id);
  // Entrada a medio llenar: cerrar la sesión cierra el recorrido y no guarda la entrada.
  await startWithKeyboard(page, 'guia-registrar-mercaderia');
  await next(page);
  await waitForScreen(page, '#/entrada', 'Entrada de mercadería');
  await atStep(page, 2, 11, page.locator('.field', { has: page.getByRole('combobox', { name: 'Producto', exact: true }) }));
  await page.getByRole('combobox', { name: 'Producto', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('melo');
  await page.getByRole('option', { name: /Meloxicam/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('combobox', { name: 'Unidad', exact: true }).waitFor();
  await next(page);
  await atStep(page, 3, 11, page.locator('.field', { has: page.getByRole('combobox', { name: 'Unidad', exact: true }) }));
  await next(page);
  await atStep(page, 4, 11, page.locator('.field', { has: page.getByLabel('Cantidad', { exact: true }) }));
  await page.getByLabel('Cantidad', { exact: true }).focus();
  await page.keyboard.type('10');
  await next(page);
  await atStep(page, 5, 11, page.locator('.field', { has: page.getByLabel('Costo por unidad (L)') }));
  await page.getByLabel('Costo por unidad (L)').focus();
  await page.keyboard.type('3.50');
  await next(page);
  await atStep(page, 6, 11, page.locator('.field', { has: page.getByRole('textbox', { name: 'Vencimiento' }) }));
  await page.getByRole('textbox', { name: 'Vencimiento' }).focus();
  await page.keyboard.type('2099-06-01');
  const entryTargets = [
    page.getByRole('button', { name: 'Producto nuevo' }),
    page.getByRole('button', { name: 'Agregar otro producto' }),
    page.locator('.entry-total'),
    page.getByRole('button', { name: 'Guardar entrada' }),
  ];
  for (const [i, target] of entryTargets.entries()) {
    await next(page);
    await atStep(page, 7 + i, 11, target);
  }
  await page.getByRole('button', { name: 'Guardar entrada' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.toast', { hasText: 'Entrada registrada.' }).waitFor();
  await next(page);
  await atStep(page, 11, 11, page.locator('.sidebar [data-nav="inventario"]'));
  await finish(page);
  assert.equal(stockOf(dataDir, product.id), before + 10000);

  // Hacer un ajuste de inventario: restar 2 pastillas dañadas.
  await startWithKeyboard(page, 'guia-ajuste-de-inventario');
  await next(page);
  await waitForScreen(page, '#/inventario', 'Inventario');
  await atStep(page, 2, 12, page.getByLabel('Buscar por nombre o código'));
  await next(page);
  await atStep(page, 3, 12, page.locator('main [aria-label="Alerta"]'));
  await next(page);
  await atStep(page, 4, 12, page.getByRole('link', { name: /Meloxicam 15 mg/ }).first());
  await page
    .getByRole('link', { name: /Meloxicam 15 mg/ })
    .first()
    .focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /^#\/inventario\/\d+$/.test(location.hash) && document.querySelector('#product-stock'));
  await next(page);
  await atStep(page, 5, 12, page.locator('section, .panel', { has: page.locator('#product-stock') }).last());
  await next(page);
  await atStep(page, 6, 12, page.getByRole('button', { name: 'Ajustar inventario' }));
  await page.getByRole('button', { name: 'Ajustar inventario' }).focus();
  await page.keyboard.press('Enter');
  const adjust = page.getByRole('dialog', { name: 'Ajustar inventario: Meloxicam 15 mg' });
  await adjust.waitFor();
  await next(page);
  await atStep(page, 7, 12, adjust.getByRole('radiogroup'));
  await next(page);
  await atStep(page, 8, 12, adjust.locator('.field', { has: page.getByRole('combobox', { name: 'Motivo', exact: true }) }));
  await adjust.getByRole('combobox', { name: 'Motivo', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dañado');
  await page.keyboard.press('Enter');
  await next(page);
  await atStep(page, 9, 12, adjust.locator('.field', { has: page.getByLabel('Cantidad, en pastillas') }));
  await adjust.getByLabel('Cantidad, en pastillas').focus();
  await page.keyboard.type('2');
  await next(page);
  await atStep(page, 10, 12, adjust.locator('.field', { has: page.getByLabel('Nota (opcional)') }));
  await adjust.getByLabel('Nota (opcional)').focus();
  await page.keyboard.type('Se mojaron');
  await next(page);
  await atStep(page, 11, 12, adjust.getByRole('button', { name: 'Registrar ajuste' }));
  await adjust.getByRole('button', { name: 'Registrar ajuste' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.toast', { hasText: 'Ajuste registrado.' }).waitFor();
  await next(page);
  await atStep(page, 12, 12, page.locator('section, .panel', { has: page.locator('#product-history') }).last());
  await finish(page);
  assert.equal(stockOf(dataDir, product.id), before + 8000);

  // Cerrar la caja con lo contado.
  await startWithKeyboard(page, 'guia-cerrar-la-caja');
  await next(page);
  await waitForScreen(page, '#/caja', 'Caja');
  await atStep(page, 2, 8, page.locator('section, .panel', { has: page.locator('#cash-withdrawals') }).last());
  await next(page);
  await atStep(page, 3, 8, page.getByRole('button', { name: 'Registrar salida' }));
  await next(page);
  await atStep(page, 4, 8, page.getByRole('button', { name: /^Cerrar la caja del/ }));
  await page.getByRole('button', { name: /^Cerrar la caja del/ }).focus();
  await page.keyboard.press('Enter');
  const close = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
  await close.waitFor();
  await next(page);
  await atStep(page, 5, 8, close.locator('.field', { has: page.getByLabel('Efectivo contado en la gaveta (L)') }));
  await close.getByLabel('Efectivo contado en la gaveta (L)').focus();
  // Fondo 0 + 30.00 de la venta + 5.00 del abono - 10.00 devueltos.
  await page.keyboard.type('25');
  // La diferencia aparece justo debajo de lo contado: el recuadro la rodea también y no la tapa.
  await close.locator('.cash-difference', { hasText: 'Diferencia' }).waitFor();
  await ringOn(page, close.locator('.cash-difference'));
  await next(page);
  await atStep(page, 6, 8, close.locator('.field', { has: page.getByLabel('Nota (opcional)') }));
  await next(page);
  await atStep(page, 7, 8, close.getByRole('button', { name: 'Cerrar caja' }));
  await close.getByRole('button', { name: 'Cerrar caja' }).focus();
  await page.keyboard.press('Enter');
  await close.waitFor({ state: 'detached' });
  await next(page);
  await atStep(page, 8, 8, page.getByRole('button', { name: 'Reabrir la caja' }));
  await finish(page);
  assert.deepEqual(readDb(dataDir, 'SELECT counted_cash_cents AS counted, expected_cash_cents AS expected FROM cash_closings'), [
    { counted: 2500, expected: 2500 },
  ]);
});

test('Fase 11 con el mouse: cada recorrido se recorre con Siguiente y Anterior hasta Terminar, y quien no hace la tarea no ve el botón', async (t) => {
  const { page } = await launchTemp(t, { user: 'administrador' });
  await seed(page);
  for (const guide of HELP_GUIDES) {
    const total = TOURS[guide.key].steps.length;
    await goTo(page, `#/ayuda/${guide.key}`);
    await page.getByRole('button', { name: 'Empezar el recorrido guiado' }).click();
    const tour = page.getByRole('dialog', { name: guide.title });
    await tour.waitFor();
    assert.equal(await tour.getByRole('button', { name: 'Anterior' }).isDisabled(), true);
    await tour.getByRole('button', { name: 'Siguiente' }).click();
    await tour.locator('.tour-progress', { hasText: `Paso 2 de ${total}` }).waitFor();
    await tour.getByRole('button', { name: 'Anterior' }).click();
    await tour.locator('.tour-progress', { hasText: `Paso 1 de ${total}` }).waitFor();
    for (let step = 2; step <= total; step += 1) {
      await tour.getByRole('button', { name: 'Siguiente' }).click();
      await tour.locator('.tour-progress', { hasText: `Paso ${step} de ${total}` }).waitFor();
    }
    await tour.getByRole('button', { name: 'Terminar' }).click();
    await tour.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.tour-ring').count(), 0);
  }
  await page.locator('.toast', { hasText: 'Recorrido terminado.' }).first().waitFor();
  await signOut(page, 'Administrador');
});

test('Fase 11: un recorrido interrumpido a la mitad no deja datos a medias', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  const { product } = await seed(page);
  const stock = stockOf(dataDir, product.id);
  const counts = () =>
    readDb(
      dataDir,
      `SELECT (SELECT count(*) FROM sales) AS sales, (SELECT count(*) FROM inventory_movements) AS movements,
              (SELECT count(*) FROM credit_payments) AS payments, (SELECT count(*) FROM cash_withdrawals) AS withdrawals`,
    )[0];
  const initial = counts();

  // Venta armada y ventana Cobrar con el efectivo escrito: Alt+S sale del recorrido y la ventana sigue igual, sin cobrar.
  await startWithKeyboard(page, 'guia-hacer-una-venta');
  await next(page);
  await waitForScreen(page, '#/vender', 'Vender');
  await page.getByRole('combobox', { name: /Buscar producto o servicio/ }).focus();
  await addToSale(page, 'melo', 'Meloxicam 15 mg');
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.getByLabel('Efectivo recibido (L)').focus();
  await page.keyboard.type('20');
  await page.keyboard.press('Alt+S');
  await page.locator('.tour').waitFor({ state: 'detached' });
  assert.equal(await checkout.getByLabel('Efectivo recibido (L)').inputValue(), '20');
  assert.deepEqual(counts(), initial);
  // Cancelar el cobro descarta lo escrito; la venta queda armada en Vender, sin guardar.
  await page.keyboard.press('Escape');
  await checkout.getByRole('button', { name: 'Descartar cambios' }).click();
  await checkout.waitFor({ state: 'detached' });
  await page.getByRole('textbox', { name: 'Cantidad de Meloxicam 15 mg' }).waitFor();
  assert.deepEqual(counts(), initial);

  // Ajuste a medio escribir: Esc con el cursor en el globo sale del recorrido y no cierra la ventana.
  await startWithKeyboard(page, 'guia-ajuste-de-inventario');
  await next(page);
  await waitForScreen(page, '#/inventario', 'Inventario');
  // En el paso 4 el globo queda junto al producto, sin taparlo.
  for (const step of [2, 3, 4]) await atStep(page, step, 12).then(() => step < 4 && next(page));
  await page
    .getByRole('link', { name: /Meloxicam 15 mg/ })
    .first()
    .click();
  await page.locator('#product-stock').waitFor();
  await page.getByRole('button', { name: 'Ajustar inventario' }).click();
  const adjust = page.getByRole('dialog', { name: 'Ajustar inventario: Meloxicam 15 mg' });
  await adjust.getByLabel('Cantidad, en pastillas').fill('4');
  await page.getByRole('dialog', { name: 'Hacer un ajuste de inventario' }).getByRole('button', { name: 'Siguiente' }).focus();
  await page.keyboard.press('Escape');
  await page.locator('.tour').waitFor({ state: 'detached' });
  assert.equal(await adjust.getByLabel('Cantidad, en pastillas').inputValue(), '4');
  await adjust.getByRole('button', { name: 'Cancelar' }).click();
  await adjust.getByRole('button', { name: 'Descartar cambios' }).click();
  await adjust.waitFor({ state: 'detached' });

  // Salida para gastos a medio escribir: Salir del recorrido deja la ventana como estaba.
  await startWithKeyboard(page, 'guia-cerrar-la-caja');
  await next(page);
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  const withdrawal = page.getByRole('dialog', { name: 'Registrar salida para gastos' });
  await withdrawal.getByLabel('Monto (L)').fill('15');
  await page.getByRole('dialog', { name: 'Cerrar la caja' }).getByRole('button', { name: 'Salir del recorrido' }).click();
  await page.locator('.tour').waitFor({ state: 'detached' });
  assert.equal(await withdrawal.getByLabel('Monto (L)').inputValue(), '15');
  await withdrawal.getByRole('button', { name: 'Cancelar' }).click();
  await withdrawal.getByRole('button', { name: 'Descartar cambios' }).click();
  await withdrawal.waitFor({ state: 'detached' });
  // Entrada a medio llenar: cerrar la sesión cierra el recorrido y no guarda la entrada.
  await startWithKeyboard(page, 'guia-registrar-mercaderia');
  await next(page);
  await waitForScreen(page, '#/entrada', 'Entrada de mercadería');
  await page.getByLabel('Cantidad', { exact: true }).fill('7');
  await signOut(page, 'Cajero');
  assert.equal(await page.locator('.tour').count(), 0);
  assert.deepEqual(counts(), initial);
  assert.equal(stockOf(dataDir, product.id), stock);
});

test('Fase 11 con una ventana abierta: el foco vuelve a la ventana, el aviso nombra la pantalla del paso y al salir no queda nada', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero' });
  await seed(page);
  const tour = page.getByRole('dialog', { name: 'Vender a crédito' });
  const note = tour.locator('.tour-note');
  const inDialog = (dialog) => dialog.evaluate((el) => el.contains(document.activeElement));

  // Paso de otra pantalla sin ventana abierta: se cambió de pantalla a mano.
  await startWithKeyboard(page, 'guia-vender-a-credito');
  await next(page);
  await waitForScreen(page, '#/clientes', 'Clientes con crédito');
  await goTo(page, '#/caja');
  await waitForScreen(page, '#/caja', 'Caja');
  await atStep(page, 2, 9, false);
  assert.equal(
    await note.textContent(),
    'Este paso es en la pantalla Clientes con crédito. Abrir Clientes con crédito desde el menú, o pasar al paso siguiente.',
  );

  await next(page);
  await waitForScreen(page, '#/vender', 'Vender');
  await page.getByRole('combobox', { name: /Buscar producto o servicio/ }).focus();
  await addToSale(page, 'melo', 'Meloxicam 15 mg');
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  for (const step of [4, 5, 6]) {
    await next(page);
    await tour.locator('.tour-progress', { hasText: `Paso ${step} de 9` }).waitFor();
  }
  await page.keyboard.press('Alt+4');
  // La ventana es aria-modal: el paso también se anuncia desde adentro de ella.
  await checkout.locator('[aria-live]', { hasText: 'Paso 6 de 9' }).waitFor({ state: 'attached' });
  await page.keyboard.type('Juan');
  await checkout.locator('.search-option', { hasText: 'Juan Pérez' }).waitFor();
  await page.keyboard.press('Enter');
  await checkout.locator('.facts', { hasText: 'Juan Pérez' }).waitFor();
  const amount = checkout.getByLabel('Monto en efectivo (L)');
  await amount.focus();

  // Anterior con el mouse hasta un paso de otra pantalla: el recorrido no la abre y el aviso pide cerrar la ventana.
  for (let step = 5; step >= 2; step -= 1) {
    await tour.getByRole('button', { name: 'Anterior' }).click();
    await tour.locator('.tour-progress', { hasText: `Paso ${step} de 9` }).waitFor();
    assert.equal(await inDialog(checkout), true, `paso ${step}: el foco vuelve a la ventana`);
  }
  assert.equal(await page.evaluate(() => location.hash), '#/vender');
  // El aviso se escribe después del número de paso: se espera el texto en lugar de leerlo enseguida.
  await tour
    .locator('.tour-note', {
      hasText:
        /^Este paso es en la pantalla Clientes con crédito\. Cerrar la ventana abierta y abrir Clientes con crédito desde el menú, o pasar al paso siguiente\.$/,
    })
    .waitFor();
  for (let step = 3; step <= 6; step += 1) {
    await tour.getByRole('button', { name: 'Siguiente' }).click();
    await tour.locator('.tour-progress', { hasText: `Paso ${step} de 9` }).waitFor();
  }
  // El foco quedó en el campo de la ventana que se estaba usando, no en el globo.
  assert.equal(await amount.evaluate((el) => el === document.activeElement), true);

  // Salir con el mouse: el foco vuelve a la ventana, Alt+Flecha derecha ya no hace nada y Enter confirma el cobro.
  await tour.getByRole('button', { name: 'Siguiente' }).focus();
  await tour.getByRole('button', { name: 'Salir del recorrido' }).click();
  await tour.waitFor({ state: 'detached' });
  assert.equal(await inDialog(checkout), true);
  await page.keyboard.press('Alt+ArrowRight');
  assert.equal(await page.locator('.tour, .tour-ring').count(), 0);
  assert.equal(await page.evaluate(() => location.hash), '#/vender');
  assert.equal(await checkout.locator('[aria-live]', { hasText: 'Paso' }).count(), 0);
  await page.keyboard.press('Enter');
  const saved = page.getByRole('dialog', { name: 'Venta P-000001 guardada' });
  await saved.waitFor();
  await closeSaved(page, saved);
  assert.deepEqual(readDb(dataDir, 'SELECT s.code, c.credit_cents AS credit FROM sales s JOIN sale_credits c ON c.sale_id = s.id'), [
    { code: 'P-000001', credit: 1000 },
  ]);

  // Esc en el globo con una ventana abierta: el foco vuelve a su primer campo, no a un botón oculto.
  await startWithKeyboard(page, 'guia-cerrar-la-caja');
  await next(page);
  await waitForScreen(page, '#/caja', 'Caja');
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  const withdrawal = page.getByRole('dialog', { name: 'Registrar salida para gastos' });
  await withdrawal.waitFor();
  await page.getByRole('dialog', { name: 'Cerrar la caja' }).getByRole('button', { name: 'Siguiente' }).focus();
  await page.keyboard.press('Escape');
  await page.locator('.tour').waitFor({ state: 'detached' });
  assert.equal(await inDialog(withdrawal), true);
  assert.equal(await page.evaluate(() => document.activeElement.offsetParent !== null), true);
  await withdrawal.getByRole('button', { name: 'Cancelar' }).click();
  await withdrawal.waitFor({ state: 'detached' });
});

test('Fase 11: el superadmin no ve los recorridos de las tareas del negocio', async (t) => {
  const { page } = await launchTemp(t, { user: 'moises' });
  for (const guide of HELP_GUIDES) {
    await goTo(page, `#/ayuda/${guide.key}`);
    await waitForScreen(page, `#/ayuda/${guide.key}`, `Guía: ${guide.title}`);
    assert.equal(await page.getByRole('button', { name: 'Empezar el recorrido guiado' }).count(), 0, guide.key);
  }
});
