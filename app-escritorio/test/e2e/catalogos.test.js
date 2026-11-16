import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

const panel = (page, title) => page.locator('section.panel', { has: page.getByRole('heading', { name: title }) });

test('el cajero agrega, renombra, desactiva y activa categorías y unidades, con teclado y avisos', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await page.getByRole('link', { name: 'Categorías y unidades' }).click();
    await waitForScreen(page, '#/categorias-y-unidades', 'Categorías y unidades');
    const categories = panel(page, 'Categorías');
    const units = panel(page, 'Unidades');
    await categories.getByText('Todavía no hay categorías.', { exact: false }).waitFor();

    // Vacío y Enter: el aviso aparece junto al campo.
    const newCategory = categories.getByLabel('Nueva categoría');
    await newCategory.press('Enter');
    await categories.locator('.field-error', { hasText: 'Ingresar el nombre de la categoría.' }).waitFor();
    assert.equal(await newCategory.getAttribute('aria-invalid'), 'true');

    for (const name of ['Medicinas', 'Alimento']) {
      await newCategory.fill(name);
      await newCategory.press('Enter');
      await categories.locator('tbody tr', { hasText: name }).waitFor();
    }
    assert.equal(await newCategory.inputValue(), '');
    await newCategory.fill('medicínas');
    await categories.getByRole('button', { name: 'Agregar categoría' }).click();
    await categories.locator('.field-error', { hasText: 'Ya existe una categoría con ese nombre.' }).waitFor();

    const newUnit = units.getByLabel('Nueva unidad');
    await newUnit.fill('  Libra ');
    await units.getByRole('button', { name: 'Agregar unidad' }).click();
    await units.locator('tbody td', { hasText: /^libra$/ }).waitFor();

    // Cambiar nombre: modal pequeño, con el foco en el campo.
    await categories.getByRole('button', { name: 'Cambiar nombre: Alimento' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar nombre' });
    assert.equal(await dialog.evaluate((el) => el.classList.contains('modal-sm')), true);
    await page.waitForFunction(() => document.activeElement?.closest('.modal') && document.activeElement.tagName === 'INPUT');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Medicinas');
    await page.keyboard.press('Enter');
    await dialog.locator('.field-error', { hasText: 'Ya existe otra categoría con ese nombre.' }).waitFor();
    await dialog.getByLabel('Nombre').fill('Alimento para perro');
    await page.keyboard.press('Enter');
    await page.locator('.toast', { hasText: 'Nombre cambiado.' }).waitFor();
    await categories.locator('tbody td', { hasText: 'Alimento para perro' }).waitFor();

    // Desactivar pide confirmar, en rojo, y la fila queda al final como Desactivada.
    await categories.getByRole('button', { name: 'Desactivar: Alimento para perro' }).click();
    const confirm = page.getByRole('dialog', { name: 'Desactivar categoría' });
    await confirm.getByRole('button', { name: 'Desactivar' }).click();
    await page.locator('.toast', { hasText: 'Categoría desactivada.' }).waitFor();
    await categories.getByRole('button', { name: 'Activar: Alimento para perro' }).waitFor();
    const rows = await categories.locator('tbody tr').allTextContents();
    assert.match(rows.at(-1), /Alimento para perro.*Desactivada/);
    await newCategory.fill('alimento para perro');
    await newCategory.press('Enter');
    await categories.locator('.field-error', { hasText: 'desactivada con ese nombre' }).waitFor();
    await categories.getByRole('button', { name: 'Activar: Alimento para perro' }).click();
    await page.locator('.toast', { hasText: 'Categoría activada.' }).waitFor();

    const actions = auditLog(dataDir)
      .map((r) => r.action)
      .filter((a) => /^(category|unit)_/.test(a));
    assert.deepEqual(actions, [
      'category_created',
      'category_created',
      'unit_created',
      'category_updated',
      'category_deactivated',
      'category_activated',
    ]);
    assert.deepEqual(errorLog(dataDir), []);

    // F1 abre la ayuda de esta pantalla.
    await page.keyboard.press('F1');
    await waitForScreen(page, '#/ayuda/categorias-y-unidades', 'Categorías y unidades');

    // El superadmin ve las listas, sin campos para agregar ni botones para cambiar.
    await signOut(page, 'Cajero');
    await signIn(page, 'moises');
    await page.getByRole('link', { name: 'Categorías y unidades' }).click();
    await waitForScreen(page, '#/categorias-y-unidades', 'Categorías y unidades');
    await panel(page, 'Categorías').locator('tbody tr', { hasText: 'Medicinas' }).waitFor();
    assert.equal(await page.getByLabel('Nueva categoría').count(), 0);
    assert.equal(await page.getByRole('button', { name: /^Cambiar nombre/ }).count(), 0);
  } finally {
    await app.close();
  }
});
