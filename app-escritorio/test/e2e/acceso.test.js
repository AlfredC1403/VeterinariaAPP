import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { auditLog, errorLog, heading, launchApp, PASSWORDS, prepareDataDir, signIn, signOut, tempDataDir } from './helpers.js';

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

    await signOut(page, 'Cajero');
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
    await signOut(page, 'Superadmin');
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

test('si otra ventana ya preparó la computadora, la preparación pasa al inicio de sesión', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { prepare: false });
  try {
    await heading(page, 'Preparar esta computadora');
    await prepareDataDir(dataDir);
    await page.getByLabel('Nombre de la sucursal').fill('Otra');
    await page.getByLabel('Usuario del superadmin').fill('otro');
    await page.getByLabel('Clave del superadmin', { exact: true }).fill('clave-super-2');
    await page.getByLabel('Repetir la clave del superadmin').fill('clave-super-2');
    await page.getByLabel('Clave inicial del administrador').fill('clave-inicial-a');
    await page.getByLabel('Clave inicial del cajero').fill('clave-inicial-c');
    await page.getByRole('button', { name: 'Preparar' }).click();
    await heading(page, 'Iniciar sesión');
    await signIn(page, 'cajero');
    assert.equal(await page.locator('.branch-name').textContent(), 'Principal');
  } finally {
    await app.close();
  }
});

test('el cambio obligatorio de la clave tiene su ayuda, F1 la abre y al guardar se pasa a Inicio', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir);
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  db.prepare("UPDATE users SET must_change_password = 1 WHERE username = 'cajero'").run();
  db.close();
  const { app, page } = await launchApp(dataDir, { user: null });
  try {
    await page.getByLabel('Usuario', { exact: true }).fill('cajero');
    await page.getByLabel('Clave', { exact: true }).fill(PASSWORDS.cajero);
    await page.keyboard.press('Enter');
    await heading(page, 'Cambiar la clave');
    await page.keyboard.press('F1');
    await heading(page, 'Ayuda: Iniciar sesión');
    await page.getByRole('button', { name: 'Volver' }).click();
    await heading(page, 'Cambiar la clave');
    await page.getByRole('link', { name: 'Ayuda para cambiar la clave' }).click();
    await heading(page, 'Ayuda: Iniciar sesión');
    await page.getByRole('button', { name: 'Volver' }).click();
    await heading(page, 'Cambiar la clave');
    await page.getByLabel('Clave actual').fill(PASSWORDS.cajero);
    await page.getByLabel('Clave nueva', { exact: true }).fill('          ');
    await page.getByLabel('Repetir la clave nueva').fill('          ');
    await page.getByRole('button', { name: 'Guardar clave' }).click();
    assert.equal(await fieldError(page, 'Clave nueva'), 'La clave tiene que tener letras, números o signos, no solo espacios.');
    await page.getByLabel('Clave nueva', { exact: true }).fill('mi-clave-propia');
    await page.getByLabel('Repetir la clave nueva').fill('mi-clave-propia');
    await page.getByRole('button', { name: 'Guardar clave' }).click();
    await heading(page, 'Inicio');
    assert.equal(await page.evaluate(() => location.hash), '#/inicio');
    await page.locator('.toast', { hasText: 'Clave cambiada.' }).waitFor();
  } finally {
    await app.close();
  }
});

test('con una ventana abierta, la sesión se cierra cerca del límite y de una vez; mover el mouse cuenta como uso', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero', env: { VETCASTRO_IDLE_MINUTES: '0.1' } });
  try {
    // Seis segundos moviendo el mouse, más que el límite de inactividad.
    for (let i = 0; i < 30; i += 1) {
      await page.mouse.move(100 + (i % 2) * 50, 200);
      await page.waitForTimeout(200);
    }
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');

    await page.getByRole('button', { name: 'Cajero' }).click();
    await page.getByRole('menuitem', { name: 'Cambiar la clave' }).click();
    await page.getByRole('dialog', { name: 'Cambiar la clave' }).getByLabel('Clave actual').fill('a medio escribir');
    const typedAt = Date.now();
    await page.waitForFunction(() => !document.querySelector('.modal-backdrop'), null, { timeout: 20000 });
    // El modal se cierra solo junto con la sesión, no antes, y la pantalla no queda abierta sin sesión.
    assert.equal(await page.locator('main h1').textContent(), 'Iniciar sesión');
    const elapsed = Date.now() - typedAt;
    assert.ok(elapsed < 10000, `la sesión se cerró a los ${elapsed} ms`);
  } finally {
    await app.close();
  }
});

// Revisión: con la hora atrasada la pantalla no consultaba a la capa de datos y quedaba con el usuario.
test('atrasar la hora más que la inactividad cierra la sesión en pantalla aunque se siga usando', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero', env: { VETCASTRO_IDLE_MINUTES: '0.1' } });
  try {
    const hourBack = 60 * 60_000;
    await app.evaluate((_, offset) => {
      const RealDate = Date;
      globalThis.Date = class extends RealDate {
        constructor(...args) {
          super(...(args.length ? args : [RealDate.now() + offset]));
        }
        static now() {
          return RealDate.now() + offset;
        }
      };
    }, -hourBack);
    await page.evaluate((offset) => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + offset;
    }, -hourBack);
    for (let i = 0; i < 20 && (await page.locator('main h1').textContent()) !== 'Iniciar sesión'; i += 1) {
      await page.mouse.move(100 + (i % 2) * 50, 200);
      await page.waitForTimeout(250);
    }
    assert.equal(await page.locator('main h1').textContent(), 'Iniciar sesión');
    assert.match(await page.locator('.login .form-error').textContent(), /La sesión se cerró por falta de uso/);
  } finally {
    await app.close();
  }
});

test('si entra otra persona después de una sesión vencida, se abre Inicio y no la pantalla de la anterior', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'administrador', env: { VETCASTRO_IDLE_MINUTES: '0.05' } });
  try {
    await page.evaluate(() => (location.hash = '#/ayuda'));
    await heading(page, 'Ayuda');
    await heading(page, 'Iniciar sesión', 15000);
    await signIn(page, 'cajero');
    assert.equal(await page.locator('main h1').textContent(), 'Inicio');
  } finally {
    await app.close();
  }
});
