import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

async function choose(page, scope, label, option) {
  await scope.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option }).first().click();
}

// Busca el producto en el combobox de la línea: escribir filtra en la base.
async function pickProduct(page, line, text, option) {
  await line.getByRole('combobox', { name: 'Producto', exact: true }).click();
  await page.getByRole('combobox', { name: 'Escribir para buscar' }).fill(text);
  await page.getByRole('option', { name: new RegExp(option) }).click();
  await line.getByRole('combobox', { name: 'Unidad', exact: true }).waitFor();
}

// El enlace del menú lleva, si hay alertas, el número de productos que requieren atención.
const inventoryLink = (page) => page.locator('.nav a[data-nav="inventario"]');

async function catalog(page) {
  const medicinas = await api(page, 'categories.create', { name: 'Medicinas' });
  const alimento = await api(page, 'categories.create', { name: 'Alimento' });
  const libra = await api(page, 'units.create', { name: 'libra' });
  const pastilla = await api(page, 'units.create', { name: 'pastilla' });
  const base = { allowsFraction: false, tracksExpiry: true, costCents: 100, priceCents: 200 };
  const concentrado = await api(page, 'products.create', {
    ...base,
    code: 'ALI-001',
    name: 'Concentrado para cerdo',
    categoryId: alimento.id,
    unitId: libra.id,
    allowsFraction: true,
    tracksExpiry: false,
  });
  await api(page, 'saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 });
  const meloxicam = await api(page, 'products.create', {
    ...base,
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: medicinas.id,
    unitId: pastilla.id,
  });
  return { concentrado, meloxicam };
}

test('el cajero registra una entrada de dos productos, uno en sacos, y la ve en Inventario', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await catalog(page);
    await page.getByRole('link', { name: 'Entrada de mercadería' }).click();
    await waitForScreen(page, '#/entrada', 'Entrada de mercadería');

    // Sin producto elegido, el aviso va junto al campo.
    await page.getByRole('button', { name: 'Guardar entrada' }).click();
    await page.locator('.field-error', { hasText: 'Seleccionar el producto que llegó.' }).waitFor();

    const lines = page.locator('form section.panel');
    await pickProduct(page, lines.nth(0), 'concen', 'Concentrado para cerdo');
    await choose(page, lines.nth(0), 'Unidad', 'Saco de 100 libras');
    await lines.nth(0).getByLabel('Cantidad').fill('2');
    await lines.nth(0).getByLabel('Costo por unidad (L)').fill('800');
    await lines.nth(0).getByText('Este producto no vence').waitFor();

    await page.getByRole('button', { name: 'Agregar otro producto' }).click();
    await pickProduct(page, lines.nth(1), 'MED', 'Meloxicam 15 mg');
    await lines.nth(1).getByLabel('Cantidad').fill('30');
    await lines.nth(1).getByLabel('Costo por unidad (L)').fill('1.50');
    await page.locator('.entry-total', { hasText: 'L 1,645.00' }).waitFor();

    // La fecha falta en la segunda línea: no se guarda ninguna.
    await page.getByRole('button', { name: 'Guardar entrada' }).click();
    await lines.nth(1).locator('.field-error', { hasText: 'Este producto lleva vencimiento: ingresar la fecha del lote.' }).waitFor();
    await lines.nth(1).getByLabel('Vencimiento', { exact: true }).fill('2026-01-01');
    await page.getByRole('button', { name: 'Guardar entrada' }).click();
    await lines.nth(1).locator('.field-error', { hasText: 'La fecha de vencimiento ya pasó' }).waitFor();
    await lines.nth(1).getByLabel('Vencimiento', { exact: true }).fill('2099-01-01');
    await page.getByRole('button', { name: 'Guardar entrada' }).click();
    await page.locator('.toast', { hasText: 'Entrada registrada: 2 productos.' }).waitFor();
    // La pantalla queda lista para otra entrada, con el foco en su título.
    assert.equal(await lines.count(), 1);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Entrada de mercadería');

    await inventoryLink(page).click();
    await waitForScreen(page, '#/inventario', 'Inventario');
    await page.locator('tbody tr', { hasText: 'Meloxicam 15 mg' }).waitFor();
    const rows = (await page.locator('tbody tr').allTextContents()).map((r) => r.replace(/\s+/g, ' '));
    assert.match(rows[0], /ALI-001.*Concentrado para cerdo.*Alimento.*200 libras/);
    assert.match(rows[1], /MED-001.*Meloxicam 15 mg.*30 pastillas/);
    const audit = auditLog(dataDir).filter((r) => r.action === 'inventory_entry');
    assert.equal(audit.length, 2);
  } finally {
    await app.close();
  }
});

test('desde Inventario se ajusta un producto, se anula el ajuste y la lista conserva el filtro', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    const { meloxicam } = await catalog(page);
    // Vence en 3 días: alerta roja con los 30 días que trae la instalación.
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await api(page, 'inventory.entry', {
      id: crypto.randomUUID(),
      itemId: meloxicam.id,
      quantityMilli: 30000,
      unitCostCents: 150,
      expiresOn: soon,
    });
    await inventoryLink(page).click();
    await waitForScreen(page, '#/inventario', 'Inventario');
    // El concentrado no tiene existencia: está agotado aunque no haya cantidad mínima.
    await page.locator('tbody tr', { hasText: 'Concentrado para cerdo' }).getByText('Agotado').waitFor();
    await page.locator('tbody tr', { hasText: 'Meloxicam 15 mg' }).getByText(`Vence pronto: ${soon}`).waitFor();

    await choose(page, page.locator('main'), 'Alerta', 'Vencen en 30 días o menos');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
    await page.getByRole('link', { name: 'Meloxicam 15 mg' }).click();
    await waitForScreen(page, `#/inventario/${meloxicam.id}`, 'Meloxicam 15 mg');
    const stock = page.locator('section', { has: page.getByRole('heading', { name: 'Existencia' }) });
    await stock.getByText('30 pastillas').first().waitFor();

    await page.getByRole('button', { name: 'Ajustar inventario' }).click();
    const form = page.getByRole('dialog', { name: 'Ajustar inventario: Meloxicam 15 mg' });
    // Con Vencido solo se eligen lotes vencidos, y este producto no tiene.
    await choose(page, form, 'Motivo', 'Vencido');
    await form.getByRole('combobox', { name: 'Lote del que sale', exact: true }).click();
    assert.deepEqual(await page.getByRole('option').allTextContents(), ['Los vencidos, primero el que venció antes']);
    await page.keyboard.press('Escape');
    await choose(page, form, 'Motivo', 'Dañado');
    await form.getByLabel('Cantidad, en pastillas').fill('40');
    await form.getByRole('button', { name: 'Registrar ajuste' }).click();
    await form.locator('.field-error', { hasText: 'Solo hay 30 pastillas en existencia.' }).waitFor();
    await form.getByLabel('Cantidad, en pastillas').fill('2');
    await form.getByRole('button', { name: 'Registrar ajuste' }).click();
    await page.locator('.toast', { hasText: 'Ajuste registrado.' }).waitFor();
    await stock.getByText('28 pastillas').first().waitFor();

    const history = page.locator('section', { has: page.getByRole('heading', { name: 'Historial' }) });
    await history.locator('tbody tr', { hasText: 'Ajuste: Dañado' }).waitFor();
    await history.getByRole('button', { name: /^Anular: Ajuste/ }).click();
    const voidForm = page.getByRole('dialog', { name: 'Anular operación' });
    // Issue 63: sin motivo, Anular marca el campo y no pide confirmar; con motivo, pide confirmar.
    const voidButton = voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular' });
    await voidButton.click();
    await voidForm.locator('.field-error', { hasText: 'Escribir el motivo de la anulación' }).waitFor();
    assert.equal(await voidForm.getByText('Esta acción no se puede deshacer.').isVisible(), false);
    await voidForm.getByLabel('Motivo de la anulación').fill('Se contó mal');
    await voidButton.click();
    await voidForm.getByRole('alert').getByRole('button', { name: 'Anular' }).click();
    await page.locator('.toast', { hasText: 'Operación anulada.' }).waitFor();
    await stock.getByText('30 pastillas').first().waitFor();
    await history.locator('tr.is-voided', { hasText: 'Motivo: Se contó mal' }).waitFor();

    // Al volver, la lista sigue filtrada.
    await page.getByRole('link', { name: /Volver a Inventario/ }).click();
    await waitForScreen(page, '#/inventario', 'Inventario');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
    assert.equal(await page.getByRole('combobox', { name: 'Alerta' }).textContent(), 'Vencen en 30 días o menos');
  } finally {
    await app.close();
  }
});

test('Inicio dice qué productos requieren atención, el menú cuenta cada uno una vez y cada recuadro abre Inventario filtrado', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    const { meloxicam } = await catalog(page);
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await api(page, 'inventory.entry', {
      id: crypto.randomUUID(),
      itemId: meloxicam.id,
      quantityMilli: 30000,
      unitCostCents: 150,
      expiresOn: soon,
    });
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.evaluate(() => (location.hash = '#/inicio'));
    await waitForScreen(page, '#/inicio', 'Inicio');
    const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Requiere atención' }) });
    await panel.locator('.alert-item').first().waitFor();
    // El único h2 de Inicio es Requiere atención: ya no está el aviso de la Fase 1 que decía que los reportes llegaban después.
    assert.deepEqual(await page.locator('main h2').allTextContents(), ['Requiere atención']);
    const items = (await panel.locator('.alert-item').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    assert.deepEqual(items, [
      '0 productos con lotes vencidos',
      '1 producto vence en 30 días o menos',
      '0 productos vencen en 31 a 90 días',
      '1 producto agotado',
    ]);
    assert.deepEqual(await panel.locator('.alert-item.has-items').evaluateAll((els) => els.map((el) => el.className)), [
      'alert-item tone-danger has-items',
      'alert-item tone-warning has-items',
    ]);
    // El meloxicam vence pronto y el concentrado está agotado: 2 productos.
    await page.waitForFunction(() => document.querySelector('.nav-badge')?.textContent === '2 productos requieren atención');
    assert.equal(await inventoryLink(page).getAttribute('aria-current'), null);

    await panel.getByRole('link', { name: /vence en 30 días o menos/ }).click();
    await waitForScreen(page, '#/inventario', 'Inventario');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
    assert.match(await page.locator('tbody tr').textContent(), /Meloxicam 15 mg/);
    assert.equal(await page.getByRole('combobox', { name: 'Alerta' }).textContent(), 'Vencen en 30 días o menos');

    // Al restar todo el meloxicam queda agotado: sigue contando una vez.
    await api(page, 'inventory.adjust', {
      id: crypto.randomUUID(),
      itemId: meloxicam.id,
      quantityMilli: 30000,
      direction: 'out',
      reason: 'lost',
    });
    await page.evaluate(() => (location.hash = '#/inicio'));
    await waitForScreen(page, '#/inicio', 'Inicio');
    await panel.getByRole('link', { name: /2 productos agotados/ }).waitFor();
    await page.waitForFunction(() => document.querySelector('.nav-badge')?.textContent === '2 productos requieren atención');

    // Un ajuste guardado pone el número al día sin cambiar de pantalla.
    await page.evaluate((id) => (location.hash = `#/inventario/${id}`), meloxicam.id);
    await waitForScreen(page, `#/inventario/${meloxicam.id}`, 'Meloxicam 15 mg');
    await page.getByRole('button', { name: 'Ajustar inventario' }).click();
    const form = page.getByRole('dialog', { name: 'Ajustar inventario: Meloxicam 15 mg' });
    await form.getByRole('radio', { name: 'Sumar' }).click();
    await choose(page, form, 'Motivo', 'Conteo');
    await form.getByLabel('Cantidad, en pastillas').fill('5');
    await form.getByLabel('Vencimiento del lote nuevo', { exact: true }).fill('2099-01-01');
    await form.getByRole('button', { name: 'Registrar ajuste' }).click();
    await page.locator('.toast', { hasText: 'Ajuste registrado.' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.nav-badge')?.textContent === '1 producto requiere atención');
  } finally {
    await app.close();
  }
});
