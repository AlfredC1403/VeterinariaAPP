import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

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
async function openReadyPage() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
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
  await panel.getByText('2 operaciones sin subir. Se suben solas al volver internet.').waitFor();
  assert.doesNotMatch(await panel.innerText(), /null|undefined/);
  await panel.getByRole('button', { name: 'Cerrar' }).click();

  await page.getByRole('link', { name: 'Ver el inventario guardado en este equipo' }).click();
  await page.getByText(/Sin conexión\. Existencia guardada en este equipo el \d{4}-\d{2}-\d{2} \d{2}:\d{2}/).waitFor();
  await page.getByRole('row').filter({ hasText: 'Vacuna sin conexión' }).getByText('10 dosis').waitFor();

  await context.setOffline(false);
  await indicator(page, 'Sincronizado').waitFor();
  assert.equal(await stock(productId), '8.000');
  const ops = await db.pool.query(`SELECT kind, occurred_at, created_at FROM operations WHERE product_id = $1 ORDER BY occurred_at`, [
    productId,
  ]);
  assert.deepEqual(
    ops.rows.map((r) => r.kind),
    ['entry', 'entry', 'output'],
  );
  for (const row of ops.rows.slice(1)) assert.ok(row.occurred_at <= row.created_at);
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
