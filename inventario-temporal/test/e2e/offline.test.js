import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer, TEST_CONFIG } from '../helpers.js';
import { formatDate, todayLocal } from '../../public/js/shared/format.js';
import { addDays, fromIso, toIso } from '../../public/js/shared/calendar.js';

let db;
let server;
let browser;
let data;
let api;

before(async () => {
  db = await createTestDatabase();
  data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  api = client(server.baseUrl);
  await api.login('caja', 'caja12345');
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function productWithStock(name, quantity) {
  const created = await api.post('/api/products', { branchId: data.b1, name, categoryId: data.categoryId, unit: 'dosis' });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const res = await api.post('/api/operations/entry', { id: newId(), productId: created.data.id, quantity, reason: 'Compra' });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return created.data.id;
}

async function stock(productId) {
  const { rows } = await db.pool.query(
    `SELECT coalesce(sum(m.quantity), 0)::text AS stock FROM batches b JOIN movements m ON m.batch_id = b.id
      WHERE b.product_id = $1 AND b.branch_id = $2`,
    [productId, data.b1],
  );
  return rows[0].stock;
}

// Entra y espera a que el service worker controle la página y el catálogo quede guardado.
async function openReadyPage({ beforeOpen } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await beforeOpen?.(page);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  const catalog = page.waitForResponse((r) => r.url().includes('/api/inventory/catalog') && r.ok());
  await page.getByRole('button', { name: 'Entrar' }).click();
  await catalog;
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('inventario');
        request.onsuccess = () => {
          const read = request.result.transaction('cache').objectStore('cache').getAllKeys();
          read.onsuccess = () => resolve(read.result.some((key) => String(key).startsWith('catalog:')));
          read.onerror = () => resolve(false);
        };
        request.onerror = () => resolve(false);
      }),
  );
  return { page, context, errors };
}

const indicator = (page, text) => page.getByRole('button', { name: `Estado de sincronización: ${text}` });

async function pickProduct(page, dialog, name) {
  await dialog.getByRole('combobox', { name: 'Producto' }).click();
  await page.getByRole('textbox', { name: 'Filtrar opciones' }).fill(name);
  await page.getByRole('option', { name: new RegExp(name) }).click();
}

test('entrada y salida sin conexión: sobreviven a recargar la página y al volver internet se guardan una sola vez', async () => {
  const productId = await productWithStock('Vacuna sin conexión', '10');
  const { page, context, errors } = await openReadyPage();
  await indicator(page, 'Sincronizado').waitFor();

  await context.setOffline(true);
  await page.keyboard.press('Alt+E');
  const entry = page.getByRole('dialog', { name: 'Registrar entrada' });
  await pickProduct(page, entry, 'Vacuna sin conexión');
  await entry.getByLabel(/Cantidad/).fill('3');
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await entry.waitFor({ state: 'detached' });
  await page.getByText('Entrada guardada sin conexión. Se subirá al volver internet.').waitFor();
  await indicator(page, '1 pendiente').waitFor();

  await page.keyboard.press('Alt+S');
  const output = page.getByRole('dialog', { name: 'Registrar salida' });
  await pickProduct(page, output, 'Vacuna sin conexión');
  await output.getByText('Disponible según lo guardado en este equipo: 13 dosis').waitFor();
  await output.getByLabel(/Cantidad/).fill('14');
  await output.getByText(/La cantidad supera lo disponible según lo guardado en este equipo \(13 dosis\)/).waitFor();
  await output.getByLabel(/Cantidad/).fill('5');
  const yesterday = toIso(addDays(fromIso(todayLocal(TEST_CONFIG.timeZone)), -1));
  await output.getByRole('textbox', { name: 'Fecha de la operación' }).fill(yesterday);
  await output.getByRole('button', { name: 'Guardar salida' }).click();
  await output.waitFor({ state: 'detached' });
  await indicator(page, '2 pendientes').waitFor();

  const reloaded = await page.reload();
  assert.equal(reloaded.fromServiceWorker(), true);
  await page.getByText(/^Sin conexión con el servidor\. Las entradas y salidas se guardan en este navegador/).waitFor();
  await indicator(page, '2 pendientes').click();
  const panel = page.getByRole('dialog', { name: 'Operaciones sin subir' });
  const rows = panel.getByRole('row').filter({ hasText: 'Vacuna sin conexión' });
  await rows.nth(1).waitFor();
  assert.equal(await rows.count(), 2);
  await rows.filter({ hasText: 'Entrada' }).filter({ hasText: '3 dosis' }).getByText('Pendiente').waitFor();
  await rows.filter({ hasText: 'Salida' }).filter({ hasText: '5 dosis' }).getByText('Pendiente').waitFor();
  await rows.filter({ hasText: 'Salida' }).getByText(`Fecha de la operación ${yesterday}`).waitFor();
  assert.doesNotMatch(await rows.filter({ hasText: 'Entrada' }).innerText(), /Fecha de la operación/);
  await panel.getByText('2 operaciones sin subir. Se suben solas al volver internet.').waitFor();
  assert.doesNotMatch(await panel.innerText(), /null|undefined/);
  await panel.getByRole('button', { name: 'Cerrar' }).click();

  await page.getByRole('link', { name: 'Ver el inventario guardado en este equipo' }).click();
  await page.getByText(/Sin conexión\. Existencia guardada en este equipo el \d{4}-\d{2}-\d{2} \d{2}:\d{2}/).waitFor();
  await page.getByRole('row').filter({ hasText: 'Vacuna sin conexión' }).getByText('10 dosis').waitFor();

  await context.setOffline(false);
  await indicator(page, 'Sincronizado').waitFor();
  assert.equal(await stock(productId), '8.000');
  const ops = await db.pool.query(`SELECT kind, occurred_at, created_at FROM operations WHERE product_id = $1 ORDER BY created_at`, [
    productId,
  ]);
  assert.deepEqual(
    ops.rows.map((r) => r.kind),
    ['entry', 'entry', 'output'],
  );
  for (const row of ops.rows.slice(1)) assert.ok(row.occurred_at <= row.created_at);
  assert.equal(formatDate(ops.rows.find((r) => r.kind === 'output').occurred_at.toISOString(), TEST_CONFIG.timeZone), yesterday);
  await page.getByText('Sin conexión con el servidor.', { exact: false }).first().waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('una salida sin conexión que al subirse ya no tiene existencia queda con error y se descarta', async () => {
  const productId = await productWithStock('Jarabe sin conexión', '2');
  const { page, context, errors } = await openReadyPage();

  await context.setOffline(true);
  await page.keyboard.press('Alt+S');
  const output = page.getByRole('dialog', { name: 'Registrar salida' });
  await pickProduct(page, output, 'Jarabe sin conexión');
  await output.getByLabel(/Cantidad/).fill('2');
  await output.getByRole('button', { name: 'Guardar salida' }).click();
  await output.waitFor({ state: 'detached' });
  await indicator(page, '1 pendiente').waitFor();

  const meanwhile = await api.post('/api/operations/output', { id: newId(), productId, quantity: '2', reason: 'Venta' });
  assert.equal(meanwhile.status, 201);

  await context.setOffline(false);
  await page.getByText('1 operación no se pudo subir.', { exact: false }).waitFor();
  assert.equal(await page.locator('.toast-error').count(), 1);
  await indicator(page, '1 con error').click();
  const panel = page.getByRole('dialog', { name: 'Operaciones sin subir' });
  const row = panel.getByRole('row').filter({ hasText: 'Jarabe sin conexión' });
  await row.getByText('Con error').waitFor();
  await row.getByText('No hay suficiente existencia. Disponible: 0 dosis.').waitFor();

  await row.getByRole('button', { name: 'Descartar' }).click();
  await row.getByText('Descartar esta salida: no se va a subir.').waitFor();
  await row.getByRole('button', { name: 'Cancelar' }).click();
  await row.getByRole('button', { name: 'Reintentar' }).waitFor();
  await row.getByRole('button', { name: 'Descartar' }).click();
  await row.getByRole('group', { name: 'Confirmar descarte' }).getByRole('button', { name: 'Descartar' }).click();
  await panel.getByText('No hay operaciones sin subir.', { exact: false }).waitFor();
  await page.getByText('Salida descartada.').waitFor();
  await indicator(page, 'Sincronizado').waitFor();

  assert.equal(await stock(productId), '0.000');
  const { rows } = await db.pool.query(`SELECT count(*)::int AS n FROM operations WHERE product_id = $1`, [productId]);
  assert.equal(rows[0].n, 2);
  assert.deepEqual(errors, []);
  await context.close();
});

test('sin conexión y sin haber entrado antes en el equipo, avisa que hace falta internet', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Sin conexión con el servidor. Para entrar en este equipo hace falta internet.').waitFor();
  await context.close();
});

async function openSessions() {
  const { rows } = await db.pool.query(
    `SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.username = 'caja' AND s.ended_at IS NULL`,
  );
  return rows[0].n;
}

test('sin conexión la sesión se cierra por inactividad y no se puede volver a entrar sin internet', async () => {
  const { page, context, errors } = await openReadyPage({ beforeOpen: (p) => p.clock.install() });
  await context.setOffline(true);
  await page.clock.fastForward('29:00');
  await indicator(page, 'Sincronizado').waitFor();
  await page.clock.fastForward('02:00');
  await page.getByText('La sesión terminó por inactividad. Iniciar sesión de nuevo.').waitFor();
  await page.reload();
  await page.getByText('Sin conexión con el servidor. Para entrar en este equipo hace falta internet.').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('al recargar sin conexión con la última actividad vencida, no entra con el usuario guardado', async () => {
  const { page, context } = await openReadyPage();
  await context.setOffline(true);
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('inventario');
        request.onsuccess = () => {
          const tx = request.result.transaction('cache', 'readwrite');
          tx.objectStore('cache').put(Date.now() - 31 * 60_000, 'lastActivityAt');
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await page.getByText('La sesión terminó por inactividad. Para entrar de nuevo hace falta internet.').waitFor();
  assert.equal(await page.getByRole('button', { name: /Estado de sincronización/ }).count(), 0);
  await context.close();
});

test('cerrar sesión sin conexión cierra la sesión del servidor al volver internet; el superadmin ve y descarta lo pendiente de otro', async () => {
  const productId = await productWithStock('Pipeta sin conexión', '4');
  const { page, context, errors } = await openReadyPage();
  const before = await openSessions();
  await context.setOffline(true);
  await page.keyboard.press('Alt+S');
  const output = page.getByRole('dialog', { name: 'Registrar salida' });
  await pickProduct(page, output, 'Pipeta sin conexión');
  await output.getByLabel(/Cantidad/).fill('1');
  await output.getByRole('button', { name: 'Guardar salida' }).click();
  await indicator(page, '1 pendiente').waitFor();

  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  const confirm = page.getByRole('dialog', { name: 'Cerrar sesión' });
  await confirm.getByText('Queda 1 operación de Cajero A sin subir.', { exact: false }).waitFor();
  await confirm.getByRole('button', { name: 'Cerrar sesión' }).click();
  await page.getByText('En este navegador hay entradas o salidas sin subir: 1 operación de Cajero A.', { exact: false }).waitFor();
  assert.equal(await openSessions(), before);

  await context.setOffline(false);
  await page.reload();
  await page.getByLabel('Usuario').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole('button', { name: /Estado de sincronización/ }).count(), 0);
  assert.equal(await openSessions(), before - 1);

  await page.getByLabel('Usuario').fill('super');
  await page.getByLabel('Contraseña').fill('super12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await indicator(page, '1 de otro usuario').click();
  const panel = page.getByRole('dialog', { name: 'Operaciones sin subir' });
  const row = panel.getByRole('row').filter({ hasText: 'Pipeta sin conexión' });
  await row.getByText('Cajero A').waitFor();
  await row.getByRole('button', { name: 'Descartar' }).click();
  await row.getByText('Descartar esta salida de Cajero A: no se va a subir.').waitFor();
  await row.getByRole('group', { name: 'Confirmar descarte' }).getByRole('button', { name: 'Descartar' }).click();
  await panel.getByText('No hay operaciones sin subir.', { exact: false }).waitFor();
  assert.equal(await stock(productId), '4.000');
  assert.deepEqual(errors, []);
  await context.close();
});

test('con el servidor caído detrás de nginx (502) la app abre y guarda como sin conexión', async () => {
  const productId = await productWithStock('Gotas servidor caído', '5');
  const { page, context, errors } = await openReadyPage();
  await context.route('**/*', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>502 Bad Gateway</html>' }));
  await page.reload();
  await page.getByText(/^Sin conexión con el servidor\. Las entradas y salidas se guardan en este navegador/).waitFor();
  await page.keyboard.press('Alt+S');
  const output = page.getByRole('dialog', { name: 'Registrar salida' });
  await pickProduct(page, output, 'Gotas servidor caído');
  await output.getByLabel(/Cantidad/).fill('2');
  await output.getByRole('button', { name: 'Guardar salida' }).click();
  await page.getByText('Salida guardada sin conexión. Se subirá al volver internet.').waitFor();
  await context.unroute('**/*');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await indicator(page, 'Sincronizado').waitFor();
  assert.equal(await stock(productId), '3.000');
  assert.deepEqual(errors, []);
  await context.close();
});

test('si el rol cambia mientras estaba sin conexión, al volver internet la barra se ajusta y lo que quedó sin subir se sube', async () => {
  await productWithStock('Collar rol cambiado', '5');
  const { page, context, errors } = await openReadyPage();
  await context.setOffline(true);
  await page.reload();
  await page.getByText(/^Sin conexión con el servidor\. Las entradas y salidas se guardan en este navegador/).waitFor();
  await page.keyboard.press('Alt+E');
  const entry = page.getByRole('dialog', { name: 'Registrar entrada' });
  await pickProduct(page, entry, 'Collar rol cambiado');
  await entry.getByLabel(/Cantidad/).fill('1');
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await indicator(page, '1 pendiente').waitFor();
  await db.pool.query(`UPDATE users SET role = 'superadmin', branch_id = NULL WHERE username = 'caja'`);
  try {
    await context.setOffline(false);
    const nav = page.getByRole('navigation', { name: 'Secciones' });
    await nav.getByRole('link', { name: 'Administración' }).waitFor();
    // Como superadmin puede registrar en esa sucursal, lo que quedó sin subir se sube.
    await indicator(page, 'Sincronizado').waitFor();
  } finally {
    await db.pool.query(`UPDATE users SET role = 'cashier', branch_id = $1 WHERE username = 'caja'`, [data.b1]);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('lo que un cajero dejó sin subir no se sube a nombre de otro que entró en otra pestaña del mismo navegador', async () => {
  const productId = await productWithStock('Jarabe dos pestañas', '2');
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const created = await superadmin.post('/api/users', {
    username: 'cajab',
    fullName: 'Cajera B',
    role: 'cashier',
    branchId: data.b1,
    password: 'cajab12345',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const { page, context, errors } = await openReadyPage();
  await context.route('**/api/**', (route) => route.fulfill({ status: 502, body: '' }));
  await page.keyboard.press('Alt+E');
  const entry = page.getByRole('dialog', { name: 'Registrar entrada' });
  await pickProduct(page, entry, 'Jarabe dos pestañas');
  await entry.getByLabel(/Cantidad/).fill('3');
  await entry.getByRole('button', { name: 'Guardar entrada' }).click();
  await indicator(page, '1 pendiente').waitFor();

  // En otra pestaña, Cajero A cierra sesión y entra Cajera B. La cookie de sesión es la misma.
  await context.unroute('**/api/**');
  await page.route('**/api/**', (route) => route.fulfill({ status: 502, body: '' }));
  const other = await context.newPage();
  // Esta pestaña tampoco llega a subirla: así queda pendiente al cambiar de usuario.
  await other.route('**/api/operations/**', (route) => route.fulfill({ status: 502, body: '' }));
  await other.goto(server.baseUrl);
  await other.getByRole('button', { name: 'Cerrar sesión' }).click();
  await other.getByRole('dialog', { name: 'Cerrar sesión' }).getByRole('button', { name: 'Cerrar sesión' }).click();
  await other.getByLabel('Usuario').fill('cajab');
  await other.getByLabel('Contraseña').fill('cajab12345');
  await other.getByRole('button', { name: 'Entrar' }).click();
  await indicator(other, '1 de otro usuario').waitFor();

  // Vuelve el servidor para la primera pestaña: no sube la entrada de A con la sesión de B.
  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('En este navegador se entró con otro usuario. Iniciar sesión de nuevo para seguir.').waitFor();
  assert.equal(await stock(productId), '2.000');

  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await indicator(page, 'Sincronizado').waitFor();
  assert.equal(await stock(productId), '5.000');
  const { rows } = await db.pool.query(
    `SELECT u.username FROM operations o JOIN users u ON u.id = o.user_id WHERE o.product_id = $1 AND o.kind = 'entry' ORDER BY o.created_at`,
    [productId],
  );
  assert.deepEqual(
    rows.map((r) => r.username),
    ['caja', 'caja'],
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test('una pestaña sin usar no cierra la sesión mientras se trabaja en otra pestaña', async () => {
  const { page, context, errors } = await openReadyPage({ beforeOpen: (p) => p.clock.install() });
  // Lo que guarda la otra pestaña al usarse: su hora de último uso, compartida en el navegador.
  await page.evaluate(async () => {
    const { saveLastActivity } = await import('/js/offline/sync.js');
    await saveLastActivity(Date.now() + 30 * 60_000);
  });
  await page.clock.fastForward('31:00');
  await page.clock.runFor(20_000);
  assert.equal(await page.getByLabel('Usuario').count(), 0);
  await page.getByRole('navigation', { name: 'Secciones' }).waitFor();

  // Sin uso en ninguna pestaña, se cierra como siempre.
  await page.clock.fastForward('31:00');
  await page.clock.runFor(20_000);
  await page.getByText('La sesión terminó por inactividad. Iniciar sesión de nuevo.').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test('la pantalla de entrada explica la falta de internet y el exceso de intentos', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');

  await page.route('**/api/auth/login', (route) => route.fulfill({ status: 429, contentType: 'text/html', body: '<html>429</html>' }));
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Demasiados intentos desde este equipo. Esperar un minuto y volver a intentar.').waitFor();

  await page.unroute('**/api/auth/login');
  await page.route('**/api/auth/login', (route) => route.abort('internetdisconnected'));
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Sin conexión con el servidor. Para entrar en este equipo hace falta internet.').waitFor();
  await context.close();
});

test('sin conexión un orden por precio queda por nombre, con aviso, y un clic en Producto lo invierte', async () => {
  await productWithStock('Orden sin conexión A', '1');
  await productWithStock('Orden sin conexión Z', '1');
  const { page, context, errors } = await openReadyPage();
  await page.goto(`${server.baseUrl}/#/inventario`);
  await page.getByRole('table', { name: 'Inventario' }).waitFor();

  await context.setOffline(true);
  const order = page.getByRole('combobox', { name: 'Ordenar por' });
  await order.click();
  await page.getByRole('option', { name: 'Precio (mayor primero)', exact: true }).click();
  const table = page.getByRole('table', { name: 'Inventario guardado en este equipo' });
  await page.getByText('Sin conexión no se ordena por precio ni por costo: la lista va por nombre.', { exact: false }).waitFor();
  const productHeader = table.getByRole('columnheader', { name: 'Producto' });
  assert.equal(await productHeader.getAttribute('aria-sort'), 'ascending');
  const names = async () => (await table.locator('tbody .cell-title').allInnerTexts()).filter((n) => n.startsWith('Orden sin conexión'));
  assert.deepEqual(await names(), ['Orden sin conexión A', 'Orden sin conexión Z']);

  await productHeader.getByRole('button').click();
  await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"] [data-sort-key="name"]'));
  assert.deepEqual(await names(), ['Orden sin conexión Z', 'Orden sin conexión A']);
  assert.equal(await order.innerText(), 'Nombre (Z a A)');
  assert.deepEqual(errors, []);
  await context.close();
});
