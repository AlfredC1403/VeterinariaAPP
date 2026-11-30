import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { api, errorLog, goTo, launchTemp, PASSWORDS, signIn, signOut, waitForScreen } from './helpers.js';
import { startFakeDrive } from '../integration/fake-drive.js';
import { testKeys } from '../integration/cloud-helpers.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { CLOUD_CONNECTED_BASE, CLOUD_PROBLEMS, CLOUD_RATE_SEPARATOR } from '../../src/renderer/js/shared/cloud.js';

// Palabras que ninguna pantalla ni la ayuda pueden mostrar a quien usa la app (plan, sección 5 y Fase 10).
const HIDDEN = /nube|\bdrive\b|onedrive|respaldo en línea|sincroniz/i;

async function until(check, { timeout = 20_000, message = 'no pasó a tiempo' } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(message);
}

// Todo lo que se lee en la pantalla, también lo que solo oye un lector de pantalla o aparece al pasar el mouse.
const screenText = (page) =>
  page.evaluate(() =>
    [
      document.body.innerText,
      ...[...document.querySelectorAll('[title],[aria-label],[placeholder],[alt]')].flatMap((el) =>
        ['title', 'aria-label', 'placeholder', 'alt'].map((a) => el.getAttribute(a) ?? ''),
      ),
      document.title,
    ].join('\n'),
  );

const folderFiles = (drive) => {
  const folder = drive.folder('Principal');
  return folder ? drive.filesIn(folder.id) : [];
};

async function launchWithCloud(t, options = {}) {
  const drive = await startFakeDrive(t);
  const launched = await launchTemp(t, { ...options, env: { VETCASTRO_NUBE_PRUEBA: drive.url } });
  return { drive, ...launched };
}

// Excepción a RD-10: la prueba de punta a punta de "sincronización después de estar sin internet" se cumple con el respaldo externo.
test('el superadmin conecta la cuenta, la copia base y los paquetes suben solos y lo de la nube se restaura idéntico', async (t) => {
  const { drive, app, page, dataDir } = await launchWithCloud(t, { user: 'moises' });
  await page.getByRole('link', { name: 'Respaldo externo' }).click();
  await waitForScreen(page, '#/respaldo-externo', 'Respaldo externo');
  await page.getByText('Sin conectar. Mientras tanto no se arma ni se sube nada').waitFor();

  await page.getByRole('button', { name: 'Conectar la cuenta' }).click();
  const dialog = page.getByRole('dialog');
  // Sin datos, cada campo dice qué falta.
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  await dialog.getByText('Ingresar el ID del cliente de Google.').waitFor();
  await dialog.getByLabel('ID del cliente de Google').fill('cliente.apps');
  await dialog.getByLabel('Secreto del cliente').fill('secreto');
  await dialog.getByLabel('Clave pública').fill(testKeys().publicKeyPem);
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  await page.getByText(CLOUD_CONNECTED_BASE).waitFor();
  await page.getByText('Conectada', { exact: true }).waitFor();
  await until(() => folderFiles(drive).includes('base-000001.vcr'), { message: 'no subió la copia base' });

  // Un cierre de caja del cajero arma y sube un paquete.
  await signOut(page, 'Superadmin');
  await signIn(page, 'cajero');
  const items = await api(page, 'products.list', { page: 1, pageSize: 10 });
  assert.equal(items.total, 0);
  const status = await api(page, 'cash.status');
  await api(page, 'cash.close', { id: crypto.randomUUID(), countedCashCents: status.session.summary.expectedCashCents });
  await until(() => folderFiles(drive).includes('paquete-000002.vcr'), { message: 'no subió el paquete del cierre' });

  const out = path.join(path.dirname(dataDir), 'restaurada');
  fs.mkdirSync(out);
  const folder = drive.folder('Principal');
  for (const f of drive.files.values()) if (f.parents.includes(folder.id)) fs.writeFileSync(path.join(out, f.name), f.data);
  await restore({
    files: fs.readdirSync(out).map((name) => path.join(out, name)),
    privateKey: testKeys().privateKey,
    outFile: path.join(out, 'veterinaria.db'),
    workDir: path.join(out, 'trabajo'),
  });
  assert.ok(fs.existsSync(path.join(out, 'veterinaria.db')));
  assert.deepEqual(errorLog(dataDir), []);
  await app.close();
});

test('si se corta la red a mitad de la subida no aparece nada en pantalla: solo una línea en el log', async (t) => {
  const { drive, page, dataDir } = await launchWithCloud(t, { user: 'moises' });
  await api(page, 'cloud.connect', { clientId: 'cliente', clientSecret: 'secreto', publicKeyPem: testKeys().publicKeyPem });
  await until(() => folderFiles(drive).includes('base-000001.vcr'));
  await signOut(page, 'Superadmin');
  await signIn(page, 'cajero');
  drive.down = true;
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  const status = await api(page, 'cash.status');
  await api(page, 'cash.close', { id: crypto.randomUUID(), countedCashCents: status.session.summary.expectedCashCents });
  await until(() => errorLog(dataDir).some((row) => row.screen === 'respaldo nube'), { message: 'no quedó en el log' });
  assert.equal(await page.locator('.toast, [role="alert"], [role="dialog"]').count(), 0);
  assert.doesNotMatch(await screenText(page), HIDDEN);
  assert.ok(errorLog(dataDir).every((row) => row.screen === 'respaldo nube'));
  drive.down = false;
  await api(page, 'session.logout');
});

test('ninguna pantalla ni página de ayuda del cajero o del administrador menciona la nube ni la sincronización', async (t) => {
  const { page } = await launchTemp(t, { user: null });
  for (const username of ['cajero', 'administrador']) {
    await signIn(page, username, PASSWORDS[username]);
    const screens = await page.$$eval('.sidebar a[href^="#/"]', (links) => links.map((a) => a.getAttribute('href')));
    assert.ok(!screens.includes('#/respaldo-externo'));
    assert.ok(screens.length >= 8, `${username}: ${screens.join(' ')}`);
    for (const hash of screens) {
      await goTo(page, hash);
      await page.waitForFunction((h) => location.hash.startsWith(h) && document.querySelector('main h1'), hash);
      await page.waitForFunction(() => !document.querySelector('.loading'), null, { timeout: 5000 }).catch(() => {});
      assert.doesNotMatch(await screenText(page), HIDDEN, `${username} en ${hash}`);
    }
    await goTo(page, '#/ayuda');
    await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Ayuda');
    const pages = await page.$$eval('main a[href^="#/ayuda/"]', (links) => [...new Set(links.map((a) => a.getAttribute('href')))]);
    assert.ok(pages.length >= 20, `${pages.length} páginas de ayuda`);
    for (const hash of pages) {
      await goTo(page, hash);
      await page.waitForFunction((h) => location.hash === h && document.querySelector('main h1'), hash);
      assert.doesNotMatch(await screenText(page), HIDDEN, `${username} en ${hash}`);
    }
    // La pantalla del respaldo externo no abre para nadie más.
    await goTo(page, '#/respaldo-externo');
    await page.waitForFunction(() => document.querySelector('main h1'));
    assert.notEqual(await page.locator('main h1').textContent(), 'Respaldo externo');
    assert.doesNotMatch(await screenText(page), HIDDEN);
    await signOut(page, username === 'cajero' ? 'Cajero' : 'Administrador');
  }
});

async function openCloudScreen(page) {
  await goTo(page, '#/ayuda');
  await page.waitForFunction(() => document.querySelector('main h1')?.textContent === 'Ayuda');
  await goTo(page, '#/respaldo-externo');
  await waitForScreen(page, '#/respaldo-externo', 'Respaldo externo');
  await page.locator('#cloud-problem').waitFor();
}

test('el superadmin ve qué pasó sin códigos técnicos, cambia la cuenta con lo guardado y puede dejar de esperar el permiso', async (t) => {
  const { drive, page } = await launchWithCloud(t, { user: 'moises' });
  await api(page, 'cloud.connect', { clientId: 'cliente.apps', clientSecret: 'secreto', publicKeyPem: testKeys().publicKeyPem });
  await until(() => folderFiles(drive).includes('base-000001.vcr'));

  // Sin red: el último problema dice qué pasó y qué hacer; el detalle técnico queda en el log.
  drive.down = true;
  await api(page, 'cloud.uploadNow');
  await until(async () => (await api(page, 'cloud.status')).lastProblem, { message: 'no se anotó el problema' });
  await openCloudScreen(page);
  const problem = page.locator('#cloud-problem').locator('..');
  await problem.getByText(CLOUD_PROBLEMS.network).waitFor();
  assert.doesNotMatch(await problem.innerText(), /UND_ERR|ECONNRESET|fetch failed|HTTP|\[network\]/);
  // Al volver la red, una vuelta que termina bien quita el problema.
  drive.down = false;
  await api(page, 'cloud.uploadNow');
  await until(async () => !(await api(page, 'cloud.status')).lastProblem, { message: 'el problema no se quitó' });
  await openCloudScreen(page);
  await problem.getByText('Ninguno desde la última subida').waitFor();

  // Cambiar la cuenta trae el ID del cliente y la clave pública guardados; el secreto no vuelve a la pantalla.
  await page.getByRole('button', { name: 'Cambiar la cuenta' }).click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.getByLabel('ID del cliente de Google').inputValue(), 'cliente.apps');
  assert.equal(await dialog.getByLabel('Secreto del cliente').inputValue(), '');
  assert.match(await dialog.getByLabel('Clave pública').inputValue(), /BEGIN PUBLIC KEY/);
  await dialog.getByLabel('Secreto del cliente').fill('secreto');

  // Nadie acepta el permiso: Cancelar sigue activo, deja de esperar y la cuenta guardada sigue igual.
  drive.holdConsent = true;
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  await dialog.getByRole('button', { name: 'Esperando el permiso en el navegador...' }).waitFor();
  const cancel = dialog.getByRole('button', { name: 'Cancelar' });
  assert.equal(await cancel.getAttribute('aria-disabled'), null);
  await cancel.click();
  await dialog.waitFor({ state: 'detached', timeout: 5000 });
  drive.holdConsent = false;
  const status = await api(page, 'cloud.status');
  assert.equal(status.connected, true);
  assert.equal(status.clientId, 'cliente.apps');

  // Con el mismo ID y la misma clave, el aviso dice que la subida sigue, no que viene una copia base.
  await page.getByRole('button', { name: 'Cambiar la cuenta' }).click();
  await dialog.getByLabel('Secreto del cliente').fill('secreto');
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  await page.getByText('Cuenta conectada. La subida sigue con los archivos pendientes.').waitFor();

  // Un límite con separador de miles dice cómo escribirlo.
  await page.getByRole('button', { name: 'Cambiar el límite' }).click();
  await dialog.getByLabel('Límite en KB por segundo').fill('1,000');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await dialog.getByText(CLOUD_RATE_SEPARATOR).waitFor();
  await dialog.getByLabel('Límite en KB por segundo').fill('1000');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Límite guardado.').waitFor();
  assert.equal((await api(page, 'cloud.status')).rateLimitKbps, 1000);
});

test('si el respaldo externo no puede arrancar, la app abre igual y solo queda una línea en el log', async (t) => {
  const { page, dataDir } = await launchTemp(t, { user: 'cajero', env: { VETCASTRO_NUBE_PRUEBA: 'https://no-es-local.ejemplo' } });
  await page.getByRole('link', { name: 'Vender' }).click();
  await waitForScreen(page, '#/vender', 'Vender');
  const rows = errorLog(dataDir);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].screen, 'respaldo nube');
  assert.match(rows[0].message, /VETCASTRO_NUBE_PRUEBA solo acepta/);
  assert.doesNotMatch(await screenText(page), HIDDEN);
});
