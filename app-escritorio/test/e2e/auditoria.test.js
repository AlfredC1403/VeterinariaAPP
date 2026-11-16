import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorLog, fakeApiResponses, launchApp, tempDataDir, waitForScreen } from './helpers.js';

const rows = (page, n) => page.waitForFunction((count) => document.querySelectorAll('tbody tr').length === count, n);
const focused = (page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? null);
const FAILED = { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' };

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

    await page.getByLabel('Desde', { exact: true }).fill('2026-02-30');
    await page.getByLabel('Desde', { exact: true }).press('Enter');
    await page.locator('.field-error', { hasText: 'La fecha 2026-02-30 no existe.' }).waitFor();
    // La lista anterior no queda a la vista con una fecha mal escrita.
    await page.getByText('Corregir las fechas para ver los registros.').waitFor();
    assert.equal(await page.locator('tbody tr').count(), 0);
    await page.getByLabel('Desde', { exact: true }).fill('2099-01-01');
    await page.getByLabel('Desde', { exact: true }).press('Tab');
    await page.getByText('Ningún registro coincide con los filtros.').waitFor();
    await page.getByLabel('Desde', { exact: true }).fill('');
    await page.getByLabel('Desde', { exact: true }).press('Tab');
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

test('la auditoría avisa cuando algo falla, sin perder el foco ni el filtro guardado', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Auditoría' }).click();
    await waitForScreen(page, '#/auditoria', 'Auditoría');
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Abrir calendario de Desde' }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Abrir calendario de Hasta' }).count(), 1);
    await page.getByRole('combobox', { name: 'Persona' }).click();
    await page.getByRole('option', { name: /^Administrador/ }).click();
    await rows(page, 1);

    // Sin las opciones no se lista todo como si no hubiera filtro.
    await page.getByRole('link', { name: 'Inicio' }).click();
    await waitForScreen(page, '#/inicio', 'Inicio');
    await fakeApiResponses(app, { 'audit.options': FAILED });
    await page.getByRole('link', { name: 'Auditoría' }).click();
    await page.getByText('No se pudo cargar la información.').waitFor();
    assert.equal(await page.locator('tbody tr').count(), 0);
    const retry = page.getByRole('button', { name: 'Intentar de nuevo' });
    await retry.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Intentar de nuevo');
    await fakeApiResponses(app, {});
    await page.keyboard.press('Enter');
    await rows(page, 1);
    assert.match(await page.getByRole('combobox', { name: 'Persona' }).textContent(), /^Administrador/);
    // El foco pasa al contenido nuevo un cuadro después de dibujarlo.
    await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
    assert.notEqual(await focused(page), null);

    // Un filtro que la capa de datos rechaza se marca junto al campo, no como un error para reintentar.
    await fakeApiResponses(app, { 'audit.list': { ok: false, message: 'Seleccionar una persona de la lista.', field: 'userId' } });
    await page.getByRole('combobox', { name: 'Acción' }).click();
    await page.getByRole('option', { name: 'Inicio de sesión', exact: true }).click();
    await page.locator('.field-error', { hasText: 'Seleccionar una persona de la lista.' }).waitFor();
    await page.getByText('Elegir de nuevo la persona o la acción para ver los registros.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Intentar de nuevo' }).count(), 0);
    assert.equal(await page.getByRole('combobox', { name: 'Persona' }).getAttribute('aria-invalid'), 'true');
    await fakeApiResponses(app, {});

    // Hasta antes de Desde se ve igual que una fecha mal escrita.
    await page.getByLabel('Desde', { exact: true }).fill('2026-11-15');
    await page.getByLabel('Hasta', { exact: true }).fill('2026-11-14');
    await page.getByLabel('Hasta', { exact: true }).press('Enter');
    await page.locator('.field-error', { hasText: 'La fecha Hasta tiene que ser igual o posterior a Desde.' }).waitFor();
    await page.getByText('Corregir las fechas para ver los registros.').waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Persona' }).getAttribute('aria-invalid'), null);

    // Quitar filtros deja el foco en el primer filtro.
    await page.getByLabel('Hasta', { exact: true }).fill('2099-01-01');
    await page.getByLabel('Desde', { exact: true }).fill('2099-01-01');
    await page.getByLabel('Desde', { exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await focused(page), 'Persona');
    assert.match(await page.getByRole('combobox', { name: 'Acción' }).textContent(), /Todas las acciones/);
  } finally {
    await app.close();
  }
  assert.deepEqual(errorLog(dataDir), []);
});
