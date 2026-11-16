import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const facts = (page) => page.locator('dl.facts').allTextContents();

test('el administrador cambia la configuración, con avisos junto a cada campo, y queda en la auditoría', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    await page.locator('dl.facts').first().waitFor();
    const before = (await facts(page)).join(' ');
    assert.match(before, /90 días antes de vencer/);
    assert.match(before, /30 días antes de vencer/);
    assert.match(before, /80 mm/);
    assert.match(before, /Cantidad mínimaSin definir/);
    assert.match(before, /Fondo fijoSin definir/);

    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar la configuración' });
    assert.equal(await dialog.evaluate((el) => el.classList.contains('modal-md')), true);
    await dialog.getByLabel('Alerta roja, días antes de vencer').fill('120');
    await dialog.getByLabel('Ancho del ticket (mm)').fill('57');
    await dialog.getByLabel('Cantidad mínima').fill('2,5');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await dialog.locator('.field-error', { hasText: 'Los días de la alerta roja tienen que ser menos que los de la amarilla.' }).waitFor();
    await dialog.locator('.field-error', { hasText: 'La coma solo separa miles' }).waitFor();
    await dialog.locator('.field-error', { hasText: 'Ingresar el monto.' }).waitFor();
    await dialog.locator('.field-error', { hasText: 'El ancho del ticket tiene que ser un número entero de 58 a 80.' }).waitFor();

    await dialog.getByLabel('Nombre de la sucursal').fill('Sucursal Centro');
    await dialog.getByLabel('Alerta roja, días antes de vencer').fill('15');
    await dialog.getByLabel('Cantidad mínima').fill('2.5');
    await dialog.getByLabel('Fondo fijo de la caja (L)').fill('1,500.50');
    await dialog.getByLabel('Ancho del ticket (mm)').fill('58');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Configuración guardada.' }).waitFor();
    await page.locator('.branch-name', { hasText: 'Sucursal Centro' }).waitFor();
    await page.locator('dl.facts', { hasText: 'L 1,500.50' }).waitFor();
    const after = (await facts(page)).join(' ');
    assert.match(after, /15 días antes de vencer/);
    assert.match(after, /Cantidad mínima2.5/);
    assert.match(after, /58 mm/);

    // El modal vuelve a abrir con los valores guardados, escritos como se ingresan.
    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    assert.equal(await dialog.getByLabel('Fondo fijo de la caja (L)').inputValue(), '1500.50');
    assert.equal(await dialog.getByLabel('Cantidad mínima').inputValue(), '2.5');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.toast', { hasText: 'Configuración guardada.' }).count(), 1);
  } finally {
    await app.close();
  }
  const rows = auditLog(dataDir).filter((r) => r.action === 'settings_updated');
  assert.equal(rows.length, 1);
  assert.equal(JSON.parse(rows[0].after_value).fixedFundCents, 150050);
  assert.deepEqual(errorLog(dataDir), []);
});

test('el cajero no ve Configuración ni la abre por dirección', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    assert.equal(await page.getByRole('link', { name: 'Configuración' }).count(), 0);
    await page.evaluate(() => (location.hash = '#/configuracion'));
    await waitForScreen(page, '#/inicio', 'Inicio');
    assert.equal((await page.evaluate(() => window.api.call('settings.update', {}))).code, 'forbidden');
  } finally {
    await app.close();
  }
});
