import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { auditLog, errorLog, launchApp, PASSWORDS, signIn, tempDataDir, waitForScreen } from './helpers.js';

const heading = (page, text, timeout = 5000) =>
  page.waitForFunction((expected) => document.querySelector('main h1')?.textContent === expected, text, { timeout });
const rowOf = (page, username) => page.locator('tbody tr', { has: page.locator('.user-login', { hasText: new RegExp(`^${username}$`) }) });

async function signOut(page, menuName) {
  await page.getByRole('button', { name: menuName }).click();
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  await heading(page, 'Iniciar sesión');
}

async function tryLogin(page, username, password) {
  await page.getByLabel('Usuario', { exact: true }).fill(username);
  await page.getByLabel('Clave', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

// Entrar oculta el aviso anterior al enviar; el aviso que vuelve a aparecer es la respuesta de este intento.
async function failedLogin(page, username, password) {
  await tryLogin(page, username, password);
  return page.locator('.login .form-error:not([hidden])').textContent();
}

// Pide cada función a la capa de datos como lo haría la pantalla y devuelve el código de cada respuesta.
const callCodes = (page, calls) =>
  page.evaluate((list) => Promise.all(list.map(([name, args]) => window.api.call(name, args).then((r) => (r.ok ? 'ok' : r.code)))), calls);

const USER_WRITES = [
  ['users.create', { fullName: 'Ana López', username: 'ana', role: 'cajero', password: 'clave-ana-1' }],
  ['users.update', { id: 1, fullName: 'Otro nombre' }],
  ['users.setActive', { id: 1, active: false }],
  ['users.resetPassword', { id: 1, password: 'temporal-1' }],
];

test('Fase 2: el cajero no abre lo del administrador y el superadmin no cambia datos del negocio ni deja auditoría', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    for (const name of ['Usuarios', 'Auditoría', 'Configuración']) {
      assert.equal(await page.getByRole('link', { name }).count(), 0, name);
    }
    for (const hash of ['#/usuarios', '#/auditoria', '#/configuracion']) {
      await page.evaluate((h) => (location.hash = h), hash);
      await waitForScreen(page, '#/inicio', 'Inicio');
    }
    const cashier = await callCodes(page, [
      ['users.list', {}],
      ...USER_WRITES,
      ['settings.branch', {}],
      ['settings.update', { branchName: 'Otra' }],
      ['audit.list', {}],
      ['audit.options', {}],
    ]);
    assert.deepEqual(new Set(cashier), new Set(['forbidden']));
    await signOut(page, 'Cajero');

    const before = auditLog(dataDir).length;
    await signIn(page, 'moises');
    assert.deepEqual(await callCodes(page, USER_WRITES), ['forbidden', 'forbidden', 'forbidden', 'forbidden']);
    // La configuración de la sucursal sí es una herramienta del superadmin.
    const saved = await page.evaluate(async () => {
      const current = (await window.api.call('settings.branch')).value;
      return window.api.call('settings.update', { ...current, ticketWidthMm: 58 });
    });
    assert.equal(saved.ok, true, saved.message);
    const audit = await page.evaluate(() => window.api.call('audit.list', { pageSize: 50 }));
    assert.equal(audit.ok, true);
    assert.doesNotMatch(JSON.stringify(audit.value), /moises|superadmin/i);
    await signOut(page, 'Superadmin');
    assert.equal(auditLog(dataDir).length, before);
  } finally {
    await app.close();
  }
  assert.deepEqual(errorLog(dataDir), []);
});

test('Fase 2: bloqueo y desbloqueo, Soporte técnico no entra, el administrador no ve al superadmin y la auditoría no se edita', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: null });
  try {
    assert.equal(await failedLogin(page, 'soporte', 'soporte'), 'Usuario o clave incorrectos.');
    for (let i = 1; i <= 4; i += 1) assert.equal(await failedLogin(page, 'cajero', `equivocada-${i}`), 'Usuario o clave incorrectos.');
    assert.match(await failedLogin(page, 'cajero', 'equivocada-5'), /^Usuario bloqueado por varios intentos fallidos/);
    // Bloqueado, ni la clave correcta entra.
    assert.match(await failedLogin(page, 'cajero', PASSWORDS.cajero), /^Usuario bloqueado por varios intentos fallidos/);
    assert.equal((await page.evaluate(() => window.api.call('session.status'))).value.user, null);

    await signIn(page, 'administrador');
    await page.getByRole('link', { name: 'Usuarios' }).click();
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    await rowOf(page, 'cajero').filter({ hasText: 'Bloqueado hasta las' }).waitFor();
    assert.deepEqual(await page.locator('tbody .user-login').allTextContents(), ['administrador', 'cajero']);
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Todos' }).click();
    await page.getByLabel('Buscar por nombre o usuario').fill('moises');
    await page.getByText('Ningún usuario coincide con la búsqueda. Probar con otra palabra.', { exact: true }).waitFor();
    const hidden = await page.evaluate(() =>
      Promise.all(['moises', 'super', ''].map((search) => window.api.call('users.list', { status: 'all', search, pageSize: 50 }))),
    );
    assert.deepEqual(
      hidden.map((r) => r.value.rows.map((u) => u.username)),
      [[], [], ['administrador', 'cajero']],
    );
    await page.getByLabel('Buscar por nombre o usuario').fill('');

    // Restablecer la clave desbloquea al cajero.
    await rowOf(page, 'cajero').getByRole('button', { name: 'Restablecer clave' }).click();
    const reset = page.getByRole('dialog', { name: 'Restablecer clave' });
    await reset.getByLabel('Clave nueva').fill('temporal-1');
    await reset.getByLabel('Repetir la clave').fill('temporal-1');
    await reset.getByRole('button', { name: 'Restablecer' }).click();
    await page.locator('.toast', { hasText: 'Clave restablecida.' }).waitFor();

    await page.getByRole('link', { name: 'Auditoría' }).click();
    await waitForScreen(page, '#/auditoria', 'Auditoría');
    await page.locator('tbody tr').first().waitFor();
    assert.doesNotMatch(await page.locator('tbody').textContent(), /moises|Superadmin/);
    await page.getByRole('combobox', { name: 'Persona' }).click();
    await page.getByRole('option').first().waitFor();
    assert.doesNotMatch((await page.getByRole('option').allTextContents()).join(' '), /moises|Superadmin/);
    await page.keyboard.press('Escape');
    await signOut(page, 'Administrador');

    await tryLogin(page, 'cajero', 'temporal-1');
    await heading(page, 'Cambiar la clave');
  } finally {
    await app.close();
  }
  const actions = auditLog(dataDir).map((r) => r.action);
  assert.equal(actions.filter((a) => a === 'login_failed').length, 6);
  for (const action of ['user_locked', 'login_locked', 'password_reset']) assert.ok(actions.includes(action), action);

  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  try {
    assert.throws(() => db.prepare("UPDATE audit_log SET action = 'login'").run(), /La auditoría no se puede cambiar/);
    assert.throws(() => db.prepare('DELETE FROM audit_log').run(), /La auditoría no se puede borrar/);
  } finally {
    db.close();
  }
  assert.equal(auditLog(dataDir).length, actions.length);
  assert.deepEqual(errorLog(dataDir), []);
});

test('Fase 2: la sesión se cierra por inactividad sin perder lo guardado', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { env: { VETCASTRO_IDLE_MINUTES: '0.1' } });
  try {
    await page.getByRole('link', { name: 'Configuración' }).click();
    await waitForScreen(page, '#/configuracion', 'Configuración de la sucursal');
    await page.getByRole('button', { name: 'Cambiar la configuración' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar la configuración' });
    await dialog.getByLabel('Nombre de la sucursal').fill('Sucursal Norte');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Configuración guardada.' }).waitFor();

    await heading(page, 'Iniciar sesión', 20000);
    assert.match(await page.locator('.login .form-error').textContent(), /La sesión se cerró por falta de uso/);
    await signIn(page, 'administrador');
    assert.equal(await page.locator('main h1').textContent(), 'Configuración de la sucursal');
    assert.equal(await page.locator('.branch-name').textContent(), 'Sucursal Norte');
  } finally {
    await app.close();
  }
  const actions = auditLog(dataDir).map((r) => r.action);
  assert.deepEqual(actions.slice(-4), ['login', 'settings_updated', 'session_expired', 'login']);
});
