import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, launchApp, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

const waitForFocus = (page, name) =>
  page.waitForFunction((n) => (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent) === n, name, {
    timeout: 5000,
  });

test('el cajero crea un servicio, le cambia el precio sugerido y lo desactiva sin mouse en las filas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir, { user: 'cajero' });
  try {
    await page.getByRole('link', { name: 'Servicios' }).click();
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.getByText('Todavía no hay servicios. Crear el primero con Nuevo servicio.').waitFor();

    // Validación junto al campo: precio 0 y código vacío.
    await page.getByRole('button', { name: 'Nuevo servicio' }).first().click();
    const form = page.getByRole('dialog', { name: 'Nuevo servicio' });
    await form.getByLabel('Nombre').fill('Consulta general');
    await form.getByLabel('Precio sugerido (L)').fill('0');
    await form.getByRole('button', { name: 'Crear servicio' }).click();
    await form.locator('.field-error', { hasText: 'Ingresar el código.' }).waitFor();
    await form.locator('.field-error', { hasText: 'El precio tiene que ser mayor que 0.' }).waitFor();
    await form.getByLabel('Código').fill('SRV-001');
    await form.getByLabel('Precio sugerido (L)').fill('250.50');
    await form.getByRole('button', { name: 'Crear servicio' }).click();
    await page.locator('.toast', { hasText: 'Servicio creado.' }).waitFor();
    const row = page.locator('tbody tr', { hasText: 'SRV-001' });
    assert.match(await row.textContent(), /Consulta general.*L 250\.50.*Activo/);

    // Código repetido con otras mayúsculas: aviso en el campo.
    await page.getByRole('button', { name: 'Nuevo servicio' }).click();
    const again = page.getByRole('dialog', { name: 'Nuevo servicio' });
    await again.getByLabel('Código').fill('srv-001');
    await again.getByLabel('Nombre').fill('Otra consulta');
    await again.getByLabel('Precio sugerido (L)').fill('100');
    await again.getByRole('button', { name: 'Crear servicio' }).click();
    await again.locator('.field-error', { hasText: 'Ya hay un producto o servicio con ese código. Escribir otro.' }).waitFor();
    await again.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('dialog', { name: 'Nuevo servicio' }).getByRole('button', { name: 'Descartar' }).click();

    // Cambiar el precio: el formulario abre con el precio guardado y el foco vuelve al botón de la fila.
    await row.getByRole('button', { name: 'Cambiar: Consulta general' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar servicio' });
    assert.equal(await edit.getByLabel('Precio sugerido (L)').inputValue(), '250.50');
    await edit.getByLabel('Precio sugerido (L)').fill('1,275.25');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('.toast', { hasText: 'Servicio guardado.' }).waitFor();
    await row.getByText('L 1,275.25').waitFor();
    await waitForFocus(page, 'Cambiar: Consulta general');

    // Desactivar con el teclado: Tab al botón de la fila, Enter y confirmar.
    await page.keyboard.press('Tab');
    await waitForFocus(page, 'Desactivar: Consulta general');
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Desactivar servicio' }).getByRole('button', { name: 'Desactivar' }).click();
    await page.locator('.toast', { hasText: 'Servicio desactivado.' }).waitFor();
    await page
      .getByText('Ningún servicio coincide')
      .waitFor({ state: 'detached' })
      .catch(() => {});
    await page.getByText('Todavía no hay servicios').waitFor();

    const actions = auditLog(dataDir)
      .map((r) => r.action)
      .filter((a) => a.startsWith('service_'));
    assert.deepEqual(actions, ['service_created', 'service_updated', 'service_deactivated']);
    assert.deepEqual(errorLog(dataDir), []);

    await page.keyboard.press('F1');
    await waitForScreen(page, '#/ayuda/servicios', 'Ayuda: Servicios');
  } finally {
    await app.close();
  }
});

test('al crear un servicio con una búsqueda puesta, la lista va a la página donde quedó el nuevo', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    for (let i = 1; i <= 30; i += 1) {
      await api(page, 'services.create', {
        code: `S-${String(i).padStart(2, '0')}`,
        name: `Servicio ${String(i).padStart(2, '0')}`,
        priceCents: 1000,
      });
    }
    await page.getByLabel('Buscar por nombre o código').fill('servicio 0');
    await page.locator('tbody tr', { hasText: 'S-09' }).waitFor();
    await page.getByRole('button', { name: 'Nuevo servicio' }).click();
    const form = page.getByRole('dialog', { name: 'Nuevo servicio' });
    await form.getByLabel('Código').fill('VAC-DOM');
    await form.getByLabel('Nombre').fill('Vacunación a domicilio');
    await form.getByLabel('Precio sugerido (L)').fill('500');
    await form.getByRole('button', { name: 'Crear servicio' }).click();
    await page.locator('tbody tr', { hasText: 'VAC-DOM' }).waitFor();
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), '');
    assert.equal(await page.locator('tbody tr').count(), 6, 'página 2 de 31 con 25 por página');

    // Una persona que solo consulta no ve los botones.
    await signOut(page, 'Administrador');
    await signIn(page, 'moises');
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.locator('tbody tr').first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Nuevo servicio' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: /^Desactivar/ }).count(), 0);
  } finally {
    await app.close();
  }
});
