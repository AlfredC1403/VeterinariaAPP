import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let data;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const created = await superadmin.post('/api/products', {
    branchId: data.b2,
    name: 'Desparasitante',
    categoryId: data.categoryId,
    unit: 'unidad',
    salePrice: '80',
  });
  await superadmin.post('/api/operations/entry', {
    id: newId(),
    branchId: data.b2,
    productId: created.data.id,
    quantity: '4',
    reason: 'Compra',
  });
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function login(page, username, password) {
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('navigation', { name: 'Secciones' }).waitFor();
}

test('el administrador ve todas las sucursales y no tiene botones para registrar, editar, anular ni administrar usuarios', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'dueno', 'dueno12345');

  const branch = page.getByRole('combobox', { name: 'Sucursal' });
  await branch.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), ['Sucursal A', 'Sucursal B']);
  await page.getByRole('option', { name: 'Sucursal B' }).click();
  await page.getByRole('heading', { name: 'Sucursal B' }).waitFor();

  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.getByRole('link', { name: 'Administración' }).count(), 0);
  await nav.getByRole('link', { name: 'Auditoría' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Registrar (entrada|salida)/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Estado de sincronización/ }).count(), 0);
  await page.keyboard.press('Alt+E');
  await page.keyboard.press('Alt+S');
  assert.equal(await page.getByRole('dialog').count(), 0);

  await nav.getByRole('link', { name: 'Inventario' }).click();
  await page.getByRole('link', { name: 'Desparasitante' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^(Nuevo producto|Entrada|Salida)$/ }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Acciones' }).count(), 0);
  await page.getByRole('link', { name: 'Desparasitante' }).click();
  await page.getByRole('heading', { name: 'Desparasitante' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Editar producto|Registrar/ }).count(), 0);
  await page.getByRole('cell', { name: 'Compra' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Anular' }).count(), 0);

  await nav.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('cell', { name: 'Compra' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Anular' }).count(), 0);

  await page.goto(`${server.baseUrl}/#/admin/usuarios`);
  await page.getByRole('heading', { name: 'Auditoría' }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Secciones de administración' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Nuevo usuario' }).count(), 0);
  await page.getByRole('cell', { name: 'Entrada de inventario' }).first().waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /null|undefined/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('el superadmin crea el administrador del dueño y un cajero con su sucursal', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'super', 'super12345');
  await page.getByRole('link', { name: 'Administración' }).click();
  await page.getByRole('heading', { name: 'Administración' }).waitFor();

  for (const user of [
    { fullName: 'Dueño del negocio', username: 'dueno.web', role: 'Administrador' },
    { fullName: 'Cajera Sucursal B', username: 'caja.b', role: 'Cajero', branch: 'Sucursal B' },
  ]) {
    await page.getByRole('button', { name: 'Nuevo usuario' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo usuario' });
    await dialog.getByLabel('Nombre de la persona').fill(user.fullName);
    await dialog.getByLabel('Usuario para entrar').fill(user.username);
    await dialog.getByText('Administrador: solo consulta todas las sucursales.', { exact: false }).waitFor();
    await dialog.getByRole('combobox', { name: 'Rol' }).click();
    await page.getByRole('option', { name: user.role, exact: true }).click();
    const branch = dialog.getByRole('combobox', { name: 'Sucursal' });
    assert.equal(await branch.isVisible(), Boolean(user.branch));
    if (user.branch) {
      await branch.click();
      await page.getByRole('option', { name: user.branch }).click();
    }
    await dialog.getByLabel('Contraseña').fill('clave1234');
    await dialog.getByRole('button', { name: 'Crear usuario' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('row').filter({ hasText: user.username }).waitFor();
  }

  const rows = (
    await db.pool.query(`SELECT username, role, branch_id FROM users WHERE username IN ('dueno.web', 'caja.b') ORDER BY username`)
  ).rows;
  assert.deepEqual(rows, [
    { username: 'caja.b', role: 'cashier', branch_id: data.b2 },
    { username: 'dueno.web', role: 'admin', branch_id: null },
  ]);

  // El último superadmin no se desactiva, y el aviso sale junto a la casilla que se cambió.
  await page
    .getByRole('row')
    .filter({ hasText: 'super' })
    .filter({ hasText: 'Superadmin' })
    .first()
    .getByRole('button', { name: 'Editar' })
    .click();
  const edit = page.getByRole('dialog', { name: /Editar usuario/ });
  await edit.getByRole('checkbox', { name: 'Usuario activo' }).click();
  await edit.getByRole('button', { name: 'Guardar cambios' }).click();
  const activeBlock = edit.locator('.span-2').filter({ has: page.getByRole('checkbox', { name: 'Usuario activo' }) });
  await activeBlock.getByText('Tiene que quedar al menos un superadmin activo.').waitFor();
  assert.equal(await edit.getByText('Tiene que quedar al menos un superadmin activo.').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});
