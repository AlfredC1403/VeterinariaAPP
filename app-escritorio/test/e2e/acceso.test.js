import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, PASSWORDS, signIn, tempDataDir } from './helpers.js';

const fieldError = (page, label) =>
  page.getByLabel(label, { exact: true }).evaluate((input) => input.closest('.field').querySelector('.field-error').textContent);

test('primer arranque: preparar la computadora, entrar con la clave inicial y cambiarla', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { prepare: false });
  try {
    assert.equal(await page.locator('main h1').textContent(), 'Preparar esta computadora');
    await page.getByRole('button', { name: 'Preparar' }).click();
    assert.equal(await fieldError(page, 'Nombre de la sucursal'), 'Ingresar el nombre de la sucursal.');
    assert.equal(await fieldError(page, 'Clave del superadmin'), 'Ingresar la clave.');
    await page.getByLabel('Nombre de la sucursal').fill('Principal');
    await page.getByLabel('Usuario del superadmin').fill('moises');
    await page.getByLabel('Clave del superadmin', { exact: true }).fill(PASSWORDS.moises);
    await page.getByLabel('Repetir la clave del superadmin').fill('otra-cosa-1');
    await page.getByLabel('Clave inicial del administrador').fill('corta');
    await page.getByLabel('Clave inicial del cajero').fill('clave-inicial-c');
    await page.getByRole('button', { name: 'Preparar' }).click();
    assert.equal(await fieldError(page, 'Repetir la clave del superadmin'), 'Las dos claves no coinciden. Escribirlas de nuevo.');
    assert.equal(await fieldError(page, 'Clave inicial del administrador'), 'La clave tiene que tener al menos 8 caracteres.');
    await page.getByLabel('Repetir la clave del superadmin').fill(PASSWORDS.moises);
    await page.getByLabel('Clave inicial del administrador').fill('clave-inicial-a');
    await page.getByRole('button', { name: 'Preparar' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión');

    // Con Enter desde la clave, sin mouse.
    await page.getByLabel('Usuario', { exact: true }).fill('Cajero');
    await page.getByLabel('Clave', { exact: true }).fill('clave-inicial-c');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Cambiar la clave');
    await page.getByLabel('Clave actual').fill('clave-inicial-c');
    await page.getByLabel('Clave nueva', { exact: true }).fill('clave-inicial-c');
    await page.getByLabel('Repetir la clave nueva').fill('clave-inicial-c');
    await page.getByRole('button', { name: 'Guardar clave' }).click();
    assert.equal(await fieldError(page, 'Clave nueva'), 'La clave nueva tiene que ser distinta de la actual.');
    await page.getByLabel('Clave nueva', { exact: true }).fill('mi-clave-propia');
    await page.getByLabel('Repetir la clave nueva').fill('mi-clave-propia');
    await page.getByRole('button', { name: 'Guardar clave' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Inicio');
    assert.equal(await page.locator('.branch-name').textContent(), 'Principal');

    await page.getByRole('button', { name: 'Cajero' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión');
    await signIn(page, 'cajero', 'mi-clave-propia');
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');
  } finally {
    await app.close();
  }
  const actions = auditLog(dataDir).map((r) => `${r.action}:${r.username}`);
  assert.deepEqual(actions, [
    'user_created:soporte',
    'user_created:soporte',
    'login:cajero',
    'password_changed:cajero',
    'logout:cajero',
    'login:cajero',
  ]);
  assert.deepEqual(errorLog(dataDir), []);
});

test('clave equivocada, bloqueo y ayuda para entrar sin iniciar sesión', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: null });
  try {
    const formError = page.locator('.login .form-error');
    for (let i = 1; i <= 4; i += 1) {
      await page.getByLabel('Usuario', { exact: true }).fill('cajero');
      await page.getByLabel('Clave', { exact: true }).fill('equivocada');
      await page.getByRole('button', { name: 'Entrar' }).click();
      await formError.filter({ hasText: 'Usuario o clave incorrectos.' }).waitFor();
      assert.equal(await page.getByLabel('Clave', { exact: true }).inputValue(), '');
    }
    await page.getByLabel('Clave', { exact: true }).fill('equivocada');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await formError.filter({ hasText: 'Usuario bloqueado por varios intentos fallidos' }).waitFor();

    await page.getByRole('link', { name: 'Ayuda para entrar' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Ayuda: Iniciar sesión');
    // Sin sesión no se abre ninguna otra pantalla.
    await page.evaluate(() => (location.hash = '#/inicio'));
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión');
    await page.keyboard.press('F1');
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Ayuda: Iniciar sesión');
    await page.getByRole('button', { name: 'Volver' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión');

    // Soporte técnico no tiene clave y nunca entra.
    await page.getByLabel('Usuario', { exact: true }).fill('soporte');
    await page.getByLabel('Clave', { exact: true }).fill('soporte');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await formError.filter({ hasText: 'Usuario o clave incorrectos.' }).waitFor();
    const status = await page.evaluate(() => window.api.call('session.status'));
    assert.equal(status.value.user, null);
  } finally {
    await app.close();
  }
});

test('la sesión se cierra por inactividad, vuelve a la misma pantalla y el superadmin no deja auditoría', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'moises', env: { VETCASTRO_IDLE_MINUTES: '0.05' } });
  try {
    const before = auditLog(dataDir).length;
    await page.evaluate(() => (location.hash = '#/ayuda'));
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Ayuda');
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión', null, { timeout: 15000 });
    assert.match(await page.locator('.login .form-error').textContent(), /La sesión se cerró por falta de uso/);
    await signIn(page, 'moises');
    assert.equal(await page.locator('main h1').textContent(), 'Ayuda');
    await page.getByRole('button', { name: 'Superadmin' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión');
    assert.equal(auditLog(dataDir).length, before);

    await signIn(page, 'cajero');
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Iniciar sesión', null, { timeout: 15000 });
    assert.deepEqual(
      auditLog(dataDir)
        .slice(before)
        .map((r) => r.action),
      ['login', 'session_expired'],
    );
  } finally {
    await app.close();
  }
});

test('cambiar la clave desde el menú del usuario, con validación junto a cada campo', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await page.getByRole('button', { name: 'Cajero' }).click();
    await page.getByRole('menuitem', { name: 'Cambiar la clave' }).click();
    const modal = page.getByRole('dialog', { name: 'Cambiar la clave' });
    await modal.getByLabel('Clave actual').fill('equivocada');
    await modal.getByLabel('Clave nueva', { exact: true }).fill('nueva-clave-1');
    await modal.getByLabel('Repetir la clave nueva').fill('nueva-clave-1');
    await modal.getByRole('button', { name: 'Guardar clave' }).click();
    await modal.locator('.field-error', { hasText: 'La clave actual no es correcta.' }).waitFor();
    await modal.getByLabel('Clave actual').fill(PASSWORDS.cajero);
    await modal.getByRole('button', { name: 'Guardar clave' }).click();
    await page.locator('.toast', { hasText: 'Clave cambiada.' }).waitFor();
    assert.equal(await modal.count(), 0);
  } finally {
    await app.close();
  }
  assert.ok(auditLog(dataDir).some((r) => r.action === 'password_changed' && r.username === 'cajero'));
});
