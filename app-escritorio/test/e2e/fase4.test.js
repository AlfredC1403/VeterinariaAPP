import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { launchApp, tempDataDir, waitForScreen } from './helpers.js';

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

async function pickProduct(page, line, text, option) {
  await line.getByRole('combobox', { name: 'Producto', exact: true }).click();
  await page.getByRole('combobox', { name: 'Escribir para buscar' }).fill(text);
  await page.getByRole('option', { name: new RegExp(option) }).click();
  await line.getByRole('combobox', { name: 'Unidad', exact: true }).waitFor();
}

// Existencia de cada lote de un producto como suma de sus movimientos, leída de la base (RD-28), del que vence antes al último.
function lotQuantities(dataDir, itemId) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db
      .prepare(
        `SELECT coalesce(sum(m.qty_milli), 0) AS total FROM lots l LEFT JOIN inventory_movements m ON m.lot_id = l.id
         WHERE l.item_id = ? GROUP BY l.id ORDER BY l.expires_on, l.id`,
      )
      .pluck()
      .all(itemId);
  } finally {
    db.close();
  }
}

const movementSum = (dataDir, itemId) => lotQuantities(dataDir, itemId).reduce((a, b) => a + b, 0);

test('Fase 4 de punta a punta: tres lotes, una salida que toma dos, la anulación, fracciones y las guías', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    const alimento = await api(page, 'categories.create', { name: 'Alimento' });
    const medicinas = await api(page, 'categories.create', { name: 'Medicinas' });
    const libra = await api(page, 'units.create', { name: 'libra' });
    const pastilla = await api(page, 'units.create', { name: 'pastilla' });
    const concentrado = await api(page, 'products.create', {
      code: 'ALI-001',
      name: 'Concentrado para cerdo',
      categoryId: alimento.id,
      unitId: libra.id,
      allowsFraction: true,
      tracksExpiry: false,
      costCents: 800,
      priceCents: 950,
    });
    await api(page, 'saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 });
    const meloxicam = await api(page, 'products.create', {
      code: 'MED-001',
      name: 'Meloxicam 15 mg',
      categoryId: medicinas.id,
      unitId: pastilla.id,
      allowsFraction: false,
      tracksExpiry: true,
      costCents: 150,
      priceCents: 300,
    });

    // Una sola entrada: tres lotes de meloxicam con fechas distintas y dos sacos de concentrado.
    await page.getByRole('link', { name: 'Entrada de mercadería' }).click();
    await waitForScreen(page, '#/entrada', 'Entrada de mercadería');
    const lines = page.locator('form section.panel');
    const lots = [
      ['2099-06-01', '1.50'],
      ['2099-01-01', '1.25'],
      ['2099-03-01', '1.40'],
    ];
    for (const [i, [date, cost]] of lots.entries()) {
      if (i > 0) await page.getByRole('button', { name: 'Agregar otro producto' }).click();
      await pickProduct(page, lines.nth(i), 'MED', 'Meloxicam 15 mg');
      await lines.nth(i).getByLabel('Cantidad').fill('10');
      await lines.nth(i).getByLabel('Costo por unidad (L)').fill(cost);
      await lines.nth(i).getByLabel('Vencimiento', { exact: true }).fill(date);
    }
    await page.getByRole('button', { name: 'Agregar otro producto' }).click();
    await pickProduct(page, lines.nth(3), 'concen', 'Concentrado para cerdo');
    await choose(page, lines.nth(3), 'Unidad', 'Saco de 100 libras');
    await lines.nth(3).getByLabel('Cantidad').fill('2');
    await lines.nth(3).getByLabel('Costo por unidad (L)').fill('800');
    // 10 × 1.50 + 10 × 1.25 + 10 × 1.40 + 2 × 800.
    await page.locator('.entry-total', { hasText: 'L 1,641.50' }).waitFor();
    await page.getByRole('button', { name: 'Guardar entrada' }).click();
    await page.locator('.toast', { hasText: 'Entrada registrada: 4 productos.' }).waitFor();
    assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [10000, 10000, 10000]);
    assert.equal(movementSum(dataDir, meloxicam.id), 30000);
    assert.equal(movementSum(dataDir, concentrado.id), 200000);

    // El meloxicam muestra sus tres lotes, primero el que vence antes.
    await page.evaluate((id) => (location.hash = `#/inventario/${id}`), meloxicam.id);
    await waitForScreen(page, `#/inventario/${meloxicam.id}`, 'Meloxicam 15 mg');
    const stock = page.locator('section', { has: page.getByRole('heading', { name: 'Existencia' }) });
    await stock.getByText('30 pastillas').first().waitFor();
    const lotDates = await stock.locator('tbody tr td:first-child').allTextContents();
    assert.deepEqual(lotDates, ['Vigente: 2099-01-01', 'Vigente: 2099-03-01', 'Vigente: 2099-06-01']);

    // Restar 15 por conteo sale del lote que vence primero y completa con el siguiente.
    await page.getByRole('button', { name: 'Ajustar inventario' }).click();
    const form = page.getByRole('dialog', { name: 'Ajustar inventario: Meloxicam 15 mg' });
    await choose(page, form, 'Motivo', 'Conteo');
    await form.getByLabel('Cantidad, en pastillas').fill('15');
    await form.getByRole('button', { name: 'Registrar ajuste' }).click();
    await page.locator('.toast', { hasText: 'Ajuste registrado.' }).waitFor();
    await stock.getByText('15 pastillas').first().waitFor();
    const history = page.locator('section', { has: page.getByRole('heading', { name: 'Historial' }) });
    const adjustRow = history.locator('tbody tr', { hasText: 'Ajuste: Conteo' });
    // La unidad se dice una vez arriba de la tabla, no en cada celda.
    await history.getByText('Cantidades, lotes y saldo en pastillas.', { exact: false }).waitFor();
    assert.match((await adjustRow.textContent()).replace(/\s+/g, ' '), /2099-01-01: \S*10, 2099-03-01: \S*5(?!\d)/);
    assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [0, 5000, 10000]);

    // Al anular el ajuste, cada lote recupera lo que salió de él.
    await history.getByRole('button', { name: /^Anular: Ajuste/ }).click();
    const voidForm = page.getByRole('dialog', { name: 'Anular operación' });
    await voidForm.getByLabel('Motivo de la anulación').fill('Faltaba contar una caja');
    await voidForm.locator('.modal-foot').getByRole('button', { name: 'Anular' }).click();
    await voidForm.getByRole('alert').getByRole('button', { name: 'Anular' }).click();
    await page.locator('.toast', { hasText: 'Operación anulada.' }).waitFor();
    await stock.getByText('30 pastillas').first().waitFor();
    assert.deepEqual(
      (await stock.locator('tbody td').allTextContents()).filter((cell) => /^\d+ pastillas$/.test(cell.trim())),
      ['10 pastillas', '10 pastillas', '10 pastillas'],
    );
    assert.deepEqual(lotQuantities(dataDir, meloxicam.id), [10000, 10000, 10000]);

    // Fracciones: 2 sacos de 100 libras menos 7.5 libras dañadas quedan en 192.5 libras.
    await page.evaluate((id) => (location.hash = `#/inventario/${id}`), concentrado.id);
    await waitForScreen(page, `#/inventario/${concentrado.id}`, 'Concentrado para cerdo');
    await stock.getByText('200 libras').first().waitFor();
    await page.getByRole('button', { name: 'Ajustar inventario' }).click();
    const sackForm = page.getByRole('dialog', { name: 'Ajustar inventario: Concentrado para cerdo' });
    await choose(page, sackForm, 'Motivo', 'Dañado');
    await sackForm.getByLabel('Cantidad, en libras').fill('7.5');
    await sackForm.getByRole('button', { name: 'Registrar ajuste' }).click();
    await stock.getByText('192.5 libras').first().waitFor();
    assert.equal(movementSum(dataDir, concentrado.id), 192500);

    // La lista de Inventario dice lo mismo que la suma de movimientos.
    await page.evaluate(() => (location.hash = '#/inventario'));
    await waitForScreen(page, '#/inventario', 'Inventario');
    await page.locator('tbody tr', { hasText: 'Meloxicam 15 mg' }).waitFor();
    const rows = (await page.locator('tbody tr').allTextContents()).map((r) => r.replace(/\s+/g, ' '));
    assert.match(rows[0], /Concentrado para cerdo.*192\.5 libras/);
    assert.match(rows[1], /Meloxicam 15 mg.*30 pastillas/);

    // Las guías de la fase están en el índice y enlazan las páginas de sus pantallas.
    await page.evaluate(() => (location.hash = '#/ayuda'));
    await waitForScreen(page, '#/ayuda', 'Ayuda');
    const guides = page.locator('#help-guides li');
    assert.deepEqual(await guides.allTextContents(), [
      'Hacer una venta',
      'Registrar una devolución',
      'Vender a crédito',
      'Recibir un abono',
      'Cerrar la caja',
      'Registrar mercadería',
      'Hacer un ajuste de inventario',
    ]);
    await page.getByLabel('Buscar en la ayuda').fill('factura');
    assert.deepEqual(await guides.allTextContents(), ['Registrar mercadería']);
    await page.getByLabel('Buscar en la ayuda').fill('');
    await page.locator('#help-guides').getByRole('link', { name: 'Hacer un ajuste de inventario' }).click();
    await waitForScreen(page, '#/ayuda/guia-ajuste-de-inventario', 'Guía: Hacer un ajuste de inventario');
    await page.getByRole('link', { name: 'Ventana Ajustar inventario' }).click();
    await waitForScreen(page, '#/ayuda/ajustar-inventario', 'Ayuda: Ajustar inventario');
    // Volver lleva de la página a la guía, y de la guía al índice desde el que se abrió.
    await page.getByRole('button', { name: 'Volver' }).click();
    await waitForScreen(page, '#/ayuda/guia-ajuste-de-inventario', 'Guía: Hacer un ajuste de inventario');
    await page.getByRole('button', { name: 'Volver' }).click();
    await waitForScreen(page, '#/ayuda', 'Ayuda');
    await page.getByRole('heading', { name: 'Páginas de las pantallas' }).waitFor();
  } finally {
    await app.close();
  }
});
