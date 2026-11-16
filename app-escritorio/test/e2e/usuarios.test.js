import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, signIn, tempDataDir, waitForScreen } from './helpers.js';

const title = (page, text) => page.waitForFunction((t) => document.querySelector('main h1')?.textContent === t, text);
const cellTexts = (page, col) => page.locator(`tbody tr td:nth-child(${col})`).allTextContents();

async function chooseOption(page, dialog, label, option) {
  await dialog.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

test('el administrador crea, cambia, restablece y desactiva usuarios', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Usuarios' }).click();
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    await page.locator('tbody tr').first().waitFor();
    assert.deepEqual(await cellTexts(page, 2), ['administrador', 'cajero']);
    assert.equal(await page.getByText('moises').count(), 0);

    await page.getByRole('button', { name: 'Nuevo usuario' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo usuario' });
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await dialog.locator('.field-error', { hasText: 'Ingresar el nombre de la persona.' }).waitFor();
    await dialog.getByLabel('Nombre de la persona').fill('Ana López');
    await dialog.getByLabel('Usuario', { exact: true }).fill('cajero');
    await chooseOption(page, dialog, 'Puesto', 'Cajero');
    await dialog.getByLabel('Clave inicial').fill('clave-ana-1');
    await dialog.getByLabel('Repetir la clave').fill('clave-ana-1');
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await dialog.locator('.field-error', { hasText: 'Ya existe un usuario con ese nombre.' }).waitFor();
    await dialog.getByLabel('Usuario', { exact: true }).fill('ana');
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await page.locator('.toast', { hasText: 'Usuario creado.' }).waitFor();
    await page.locator('tbody tr', { hasText: 'Ana López' }).waitFor();
    assert.match(await page.locator('tbody tr', { hasText: 'Ana López' }).textContent(), /falta elegir su clave/);

    const row = page.locator('tbody tr', { hasText: 'Ana López' });
    await row.getByRole('button', { name: 'Cambiar datos' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar datos del usuario' });
    assert.equal(await edit.getByLabel('Nombre de la persona').inputValue(), 'Ana López');
    await edit.getByLabel('Nombre de la persona').fill('Ana María López');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();

    await page.locator('tbody tr', { hasText: 'Ana María López' }).getByRole('button', { name: 'Restablecer clave' }).click();
    const reset = page.getByRole('dialog', { name: 'Restablecer clave' });
    await reset.getByLabel('Clave nueva').fill('temporal-1');
    await reset.getByLabel('Repetir la clave').fill('temporal-2');
    await reset.getByRole('button', { name: 'Restablecer' }).click();
    await reset.locator('.field-error', { hasText: 'Las dos claves no coinciden.' }).waitFor();
    await reset.getByLabel('Repetir la clave').fill('temporal-1');
    await reset.getByRole('button', { name: 'Restablecer' }).click();
    await page.locator('.toast', { hasText: 'Clave restablecida.' }).waitFor();

    // Desactivar pide confirmación en rojo; Volver/Cancelar no hace nada.
    await page.locator('tbody tr', { hasText: 'Ana María López' }).getByRole('button', { name: 'Desactivar' }).click();
    const confirm = page.getByRole('dialog', { name: 'Desactivar usuario' });
    await confirm.getByRole('button', { name: 'Cancelar' }).click();
    await confirm.waitFor({ state: 'detached' });
    await page.locator('tbody tr', { hasText: 'Ana María López' }).getByRole('button', { name: 'Desactivar' }).click();
    await confirm.getByRole('button', { name: 'Desactivar', exact: true }).click();
    await page.locator('.toast', { hasText: 'Usuario desactivado.' }).waitFor();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor({ state: 'detached' });

    // El propio usuario no tiene Desactivar, y la capa de datos tampoco lo permite.
    assert.equal(await page.locator('tbody tr', { hasText: 'este usuario' }).getByRole('button', { name: 'Desactivar' }).count(), 0);
    const self = await page.evaluate(async () => {
      const { user } = (await window.api.call('session.status')).value;
      return window.api.call('users.setActive', { id: user.id, active: false });
    });
    assert.match(self.message, /propio usuario no se puede desactivar/);

    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Desactivados' }).click();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();
    await page.getByLabel('Buscar por nombre o usuario').fill('zzz');
    await page.getByText('Ningún usuario coincide con la búsqueda.').waitFor();
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr', { hasText: 'Cajero' }).waitFor();
  } finally {
    await app.close();
  }
  const actions = auditLog(dataDir).map((r) => r.action);
  for (const action of ['user_created', 'user_updated', 'password_reset', 'user_deactivated']) assert.ok(actions.includes(action), action);
  assert.deepEqual(errorLog(dataDir), []);
});

test('la lista conserva página, búsqueda y filtro al volver de la ayuda', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    for (let i = 0; i < 12; i += 1) {
      const r = await page.evaluate(
        (n) =>
          window.api.call('users.create', {
            fullName: `Persona ${String(n).padStart(2, '0')}`,
            username: `persona${n}`,
            role: 'cajero',
            password: 'clave-123-x',
          }),
        i,
      );
      assert.equal(r.ok, true, r.message);
    }
    await page.evaluate(() => (location.hash = '#/usuarios'));
    await title(page, 'Usuarios');
    await page.getByLabel('Buscar por nombre o usuario').fill('persona');
    await page.locator('tbody tr', { hasText: 'Persona 11' }).waitFor();
    await page.getByRole('combobox', { name: 'Registros por página' }).click();
    await page.getByRole('option', { name: '10' }).click();
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await page.getByText('Página 2 de 2').waitFor();
    await page.keyboard.press('F1');
    await title(page, 'Ayuda: Usuarios');
    await page.getByRole('button', { name: 'Volver' }).click();
    await title(page, 'Usuarios');
    await page.getByText('Página 2 de 2').waitFor();
    assert.equal(await page.getByLabel('Buscar por nombre o usuario').inputValue(), 'persona');
  } finally {
    await app.close();
  }
});

test('el cajero no ve Usuarios ni la abre por dirección o llamando a la capa de datos; el superadmin solo consulta', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    assert.equal(await page.getByRole('link', { name: 'Usuarios' }).count(), 0);
    await page.evaluate(() => (location.hash = '#/usuarios'));
    await waitForScreen(page, '#/inicio', 'Inicio');
    for (const [name, args] of [
      ['users.list', {}],
      ['users.create', { fullName: 'X', username: 'xxx', role: 'administrador', password: '12345678' }],
    ]) {
      const response = await page.evaluate(([n, a]) => window.api.call(n, a), [name, args]);
      assert.equal(response.code, 'forbidden', name);
    }

    await page.getByRole('button', { name: 'Cajero' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await title(page, 'Iniciar sesión');
    await signIn(page, 'moises');
    await page.getByRole('link', { name: 'Usuarios' }).click();
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Nuevo usuario' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: /Cambiar datos|Desactivar/ }).count(), 0);
    assert.deepEqual(await cellTexts(page, 2), ['administrador', 'cajero']);
  } finally {
    await app.close();
  }
});
