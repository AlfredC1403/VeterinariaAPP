import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, signIn, tempDataDir, waitForScreen } from './helpers.js';

const title = (page, text) => page.waitForFunction((t) => document.querySelector('main h1')?.textContent === t, text);
// Fila por el usuario exacto: "cajero" también aparece en la columna Puesto de otras filas.
const rowOf = (page, username) => page.locator('tbody tr', { has: page.locator('.user-login', { hasText: new RegExp(`^${username}$`) }) });
const usernames = (page) => page.locator('tbody .user-login').allTextContents();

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
    assert.deepEqual(await usernames(page), ['administrador', 'cajero']);
    assert.equal(await page.getByText('moises').count(), 0);
    // El buscador es un campo propio, sin la X que Chromium pone en los de tipo search (RD-20).
    assert.equal(await page.getByLabel('Buscar por nombre o usuario').getAttribute('type'), 'text');

    // Sin nadie desactivado, el vacío lo dice así y Quitar filtros vuelve a los activos.
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Desactivados' }).click();
    await page.getByText('No hay usuarios desactivados.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await rowOf(page, 'cajero').waitFor();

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
    await dialog.locator('.field-error', { hasText: 'Ese usuario no se puede usar. Elegir otro.' }).waitFor();
    await dialog.getByLabel('Usuario', { exact: true }).fill('ana');
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await page.locator('.toast', { hasText: 'Usuario creado.' }).waitFor();
    await page.locator('tbody tr', { hasText: 'Ana López' }).waitFor();
    assert.match(await page.locator('tbody tr', { hasText: 'Ana López' }).textContent(), /Falta elegir su clave/);

    const row = page.locator('tbody tr', { hasText: 'Ana López' });
    await row.getByRole('button', { name: 'Cambiar datos' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar datos del usuario' });
    assert.equal(await edit.getByLabel('Nombre de la persona').inputValue(), 'Ana López');
    await edit.getByLabel('Nombre de la persona').fill('Ana María López');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();

    // La búsqueda no distingue mayúsculas ni tildes.
    await page.getByLabel('Buscar por nombre o usuario').fill('MARIA LOPEZ');
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();
    await rowOf(page, 'cajero').waitFor({ state: 'detached' });
    await page.getByLabel('Buscar por nombre o usuario').fill('');
    await rowOf(page, 'cajero').waitFor();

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

    // El propio usuario no tiene Restablecer clave ni Desactivar, y la capa de datos tampoco los permite.
    const own = page.locator('tbody tr', { hasText: 'este usuario' });
    assert.equal(await own.getByRole('button', { name: /Desactivar|Restablecer clave/ }).count(), 0);
    const self = await page.evaluate(async () => {
      const { user } = (await window.api.call('session.status')).value;
      return Promise.all([
        window.api.call('users.setActive', { id: user.id, active: false }),
        window.api.call('users.resetPassword', { id: user.id, password: 'temporal-1' }),
      ]);
    });
    assert.match(self[0].message, /propio usuario no se puede desactivar/);
    assert.equal(self[1].message, 'La propia clave se cambia desde el menú con el nombre, en Cambiar la clave.');

    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Desactivados' }).click();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();
    await page.getByLabel('Buscar por nombre o usuario').fill('zzz');
    await page.getByText('Ningún usuario coincide con la búsqueda. Probar con otra palabra o mostrar Todos.').waitFor();
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Todos' }).click();
    await page.getByText('Ningún usuario coincide con la búsqueda. Probar con otra palabra.', { exact: true }).waitFor();
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Desactivados' }).click();
    await page.getByLabel('Buscar por nombre o usuario').fill('');
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor();

    // Un doble clic en Activar manda un solo pedido: un aviso y una fila de auditoría.
    await page.locator('tbody tr', { hasText: 'Ana María López' }).getByRole('button', { name: 'Activar' }).dblclick();
    await page.locator('.toast', { hasText: 'Usuario activado.' }).first().waitFor();
    await page.locator('tbody tr', { hasText: 'Ana María López' }).waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.toast', { hasText: 'Usuario activado.' }).count(), 1);
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await rowOf(page, 'cajero').waitFor();
  } finally {
    await app.close();
  }
  const actions = auditLog(dataDir).map((r) => r.action);
  for (const action of ['user_created', 'user_updated', 'password_reset', 'user_deactivated']) assert.ok(actions.includes(action), action);
  assert.equal(actions.filter((a) => a === 'user_activated').length, 1);
  assert.deepEqual(errorLog(dataDir), []);
});

test('guardar sin cambios no guarda; cambiar el propio nombre actualiza el menú; un aviso no mueve el modal', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.getByRole('link', { name: 'Usuarios' }).click();
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    const audits = auditLog(dataDir).length;

    await rowOf(page, 'cajero').getByRole('button', { name: 'Cambiar datos' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar datos del usuario' });
    await edit.getByLabel('Nombre de la persona').fill(' Cajero ');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await edit.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.toast', { hasText: 'Datos guardados.' }).count(), 0);
    assert.equal(auditLog(dataDir).length, audits);

    await page.locator('tbody tr', { hasText: 'este usuario' }).getByRole('button', { name: 'Cambiar datos' }).click();
    await edit.getByLabel('Nombre de la persona').fill('Ana Principal');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Datos guardados.' }).waitFor();
    await page.getByRole('button', { name: 'Ana Principal' }).waitFor();
    await page.locator('tbody tr', { hasText: 'Ana Principal' }).waitFor();

    // Un aviso que aparece con el modal abierto se ve encima del fondo y no empuja los campos.
    await page.getByRole('button', { name: 'Nuevo usuario' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo usuario' });
    const name = dialog.getByLabel('Nombre de la persona');
    const before = await name.boundingBox();
    await page.evaluate(async () => (await import('./js/ui/toast.js')).toast('Aviso de prueba.'));
    const shown = dialog.locator('.toast', { hasText: 'Aviso de prueba.' });
    await shown.waitFor();
    assert.deepEqual(await name.boundingBox(), before);
    assert.ok(await shown.isVisible());
  } finally {
    await app.close();
  }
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
    // Cambiar el tamaño de página antes de que llegue la búsqueda no la deshace ni vuelve a la página 1.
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

    // Quien entra después de cerrar la sesión empieza sin la búsqueda ni la página de la persona anterior.
    await page.getByRole('button', { name: 'Administrador' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await title(page, 'Iniciar sesión');
    await signIn(page, 'administrador');
    await page.getByRole('link', { name: 'Usuarios' }).click();
    await page.locator('tbody tr', { hasText: 'administrador' }).waitFor();
    assert.equal(await page.getByLabel('Buscar por nombre o usuario').inputValue(), '');
    await page.getByText('Página 1 de 1').waitFor();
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
    assert.deepEqual(await usernames(page), ['administrador', 'cajero']);
  } finally {
    await app.close();
  }
});
