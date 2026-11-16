import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorLog, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const title = (page, text) => page.waitForFunction((t) => document.querySelector('main h1')?.textContent === t, text);

test('el administrador consulta la auditoría con filtros que se conservan; el superadmin no aparece', async (t) => {
  const dataDir = tempDataDir(t);
  // El superadmin entra y sale antes: no deja nada.
  const first = await launchApp(dataDir, { user: 'moises' });
  await first.app.close();
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => window.api.call('session.login', { username: 'nadie', password: 'x' }));
    await page.getByRole('link', { name: 'Auditoría' }).click();
    await waitForScreen(page, '#/auditoria', 'Auditoría');
    await page.locator('tbody tr').first().waitFor();
    const text = await page.locator('tbody').textContent();
    assert.match(text, /Inicio de sesión/);
    assert.match(text, /Usuario escrito: nadie/);
    assert.doesNotMatch(text, /moises|Superadmin/);

    await page.getByRole('combobox', { name: 'Persona' }).click();
    assert.equal(await page.getByRole('option', { name: /Superadmin/ }).count(), 0);
    await page.getByRole('option', { name: /^Administrador/ }).click();
    await page.getByRole('combobox', { name: 'Acción' }).click();
    await page.getByRole('option', { name: 'Inicio de sesión', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);

    await page.getByLabel('Desde').fill('2026-02-30');
    await page.getByLabel('Desde').press('Enter');
    await page.locator('.field-error', { hasText: 'La fecha 2026-02-30 no existe.' }).waitFor();
    await page.getByLabel('Desde').fill('2099-01-01');
    await page.getByLabel('Desde').press('Tab');
    await page.getByText('Ningún registro coincide con los filtros.').waitFor();
    await page.getByLabel('Desde').fill('');
    await page.getByLabel('Desde').press('Tab');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);

    // Al volver de la ayuda los filtros siguen.
    await page.keyboard.press('F1');
    await title(page, 'Ayuda: Auditoría');
    await page.getByRole('button', { name: 'Volver' }).click();
    await title(page, 'Auditoría');
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
    assert.match(await page.getByRole('combobox', { name: 'Acción' }).textContent(), /Inicio de sesión/);
  } finally {
    await app.close();
  }
  assert.deepEqual(errorLog(dataDir), []);
});

test('el cajero no ve la auditoría ni la abre por dirección', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    assert.equal(await page.getByRole('link', { name: 'Auditoría' }).count(), 0);
    await page.evaluate(() => (location.hash = '#/auditoria'));
    await waitForScreen(page, '#/inicio', 'Inicio');
    assert.equal((await page.evaluate(() => window.api.call('audit.list', {}))).code, 'forbidden');
  } finally {
    await app.close();
  }
});
