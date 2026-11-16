import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, fakeApiResponses, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const facts = (page) => page.locator('dl.facts').allTextContents();

test('el administrador cambia la configuración, con avisos junto a cada campo, y queda en la auditoría', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    await page.locator('dl.facts').first().waitFor();
    // Bajo el título de cada panel queda el mismo espacio que en los demás paneles de la app.
    const gaps = await page.evaluate(() =>
      [...document.querySelectorAll('.panel')].map(
        (p) => p.querySelector('dl').getBoundingClientRect().top - p.querySelector('h2').getBoundingClientRect().bottom,
      ),
    );
    assert.deepEqual(new Set(gaps).size, 1);
    assert.ok(gaps[0] > 0);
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
    await dialog.locator('.field-error', { hasText: 'El ancho del ticket tiene que ser un número entero de 58 a 80.' }).waitFor();
    // El fondo fijo vacío no es un error: queda Sin definir.
    assert.equal((await dialog.locator('.field-error').allTextContents()).filter(Boolean).length, 3);
    assert.equal(await dialog.getByLabel('Fondo fijo de la caja (L)').getAttribute('aria-invalid'), null);

    // Un decimal entra completo y avisa; antes el largo del campo lo cortaba a un entero que se guardaba.
    for (const [label, text] of [
      ['Ancho del ticket (mm)', '70.5'],
      ['Alerta amarilla, días antes de vencer', '100.5'],
    ]) {
      const input = dialog.getByLabel(label);
      await input.fill('');
      await input.pressSequentially(text);
      assert.equal(await input.inputValue(), text, label);
    }
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    for (const message of [
      'El ancho del ticket tiene que ser un número entero de 58 a 80.',
      'Los días de la alerta amarilla tienen que ser un número entero de 1 a 365.',
    ]) {
      await dialog.locator('.field-error', { hasText: message }).waitFor();
    }

    await dialog.getByLabel('Alerta amarilla, días antes de vencer').fill('90');
    await dialog.getByLabel('Nombre de la sucursal').fill('Sucursal Centro');
    await dialog.getByLabel('Alerta roja, días antes de vencer').fill('15');
    await dialog.getByLabel('Cantidad mínima').fill('2.5');
    await dialog.getByLabel('Fondo fijo de la caja (L)').fill('1,500.50');
    await dialog.getByLabel('Ancho del ticket (mm)').fill('58');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Configuración guardada.' }).waitFor();
    await page.locator('.branch-name', { hasText: 'Sucursal Centro' }).waitFor();
    // Al cambiar el nombre solo cambia el de arriba: la pantalla no se vuelve a dibujar y el foco vuelve al botón.
    await page.waitForFunction(() => document.activeElement?.textContent === 'Cambiar la configuración');
    await page.locator('dl.facts', { hasText: 'L 1,500.50' }).waitFor();
    const after = (await facts(page)).join(' ');
    assert.match(after, /15 días antes de vencer/);
    assert.match(after, /Cantidad mínima2.5/);
    assert.match(after, /58 mm/);

    // El modal vuelve a abrir con los valores guardados, escritos como se ingresan. Sin cambios no hay aviso.
    await page.locator('.toast').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    assert.equal(await dialog.getByLabel('Fondo fijo de la caja (L)').inputValue(), '1500.50');
    assert.equal(await dialog.getByLabel('Cantidad mínima').inputValue(), '2.5');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.toast').count(), 0);

    // Los dos valores se pueden borrar otra vez; la alerta de 1 día va en singular.
    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    await dialog.getByLabel('Cantidad mínima').fill('');
    await dialog.getByLabel('Fondo fijo de la caja (L)').fill('');
    await dialog.getByLabel('Alerta roja, días antes de vencer').fill('1');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Configuración guardada.' }).waitFor();
    const cleared = (await facts(page)).join(' ');
    assert.match(cleared, /Cantidad mínimaSin definir/);
    assert.match(cleared, /Fondo fijoSin definir/);
    assert.match(cleared, /Alerta roja1 día antes de vencer/);
  } finally {
    await app.close();
  }
  const rows = auditLog(dataDir).filter((r) => r.action === 'settings_updated');
  assert.equal(rows.length, 2);
  assert.equal(JSON.parse(rows[0].after_value).fixedFundCents, 150050);
  assert.deepEqual(JSON.parse(rows[1].after_value), { expiryUrgentDays: 1, minQuantityMilli: null, fixedFundCents: null });
  assert.deepEqual(errorLog(dataDir), []);
});

test('cambiar solo el nombre se guarda con la cantidad mínima y el fondo fijo sin definir', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    await page.locator('dl.facts').first().waitFor();
    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar la configuración' });
    await dialog.getByLabel('Nombre de la sucursal').fill('Sucursal Sur');
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    await page.locator('.branch-name', { hasText: 'Sucursal Sur' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Cambiar la configuración');
    assert.match((await facts(page)).join(' '), /Cantidad mínimaSin definir.*Fondo fijoSin definir/);
  } finally {
    await app.close();
  }
  const rows = auditLog(dataDir).filter((r) => r.action === 'settings_updated');
  assert.deepEqual(JSON.parse(rows[0].after_value), { branchName: 'Sucursal Sur' });
});

test('mientras carga o si la carga falla, Cambiar la configuración queda inactivo', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await fakeApiResponses(app, { 'settings.branch': { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' } });
    await page.getByRole('link', { name: 'Configuración' }).click();
    await page.getByText('No se pudo cargar la información.').waitFor();
    const button = page.getByRole('button', { name: 'Cambiar la configuración' });
    assert.equal(await button.getAttribute('aria-disabled'), 'true');
    await button.click({ force: true });
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.getByRole('dialog').count(), 0);

    await fakeApiResponses(app, {});
    await page.getByRole('button', { name: 'Intentar de nuevo' }).click();
    await page.locator('dl.facts').first().waitFor();
    assert.equal(await button.getAttribute('aria-disabled'), null);
    await button.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Cambiar la configuración' }).waitFor();
  } finally {
    await app.close();
  }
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
