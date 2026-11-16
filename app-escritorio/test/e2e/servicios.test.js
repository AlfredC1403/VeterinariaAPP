import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditLog, errorLog, fakeApiResponses, launchApp, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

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

    // Cambiar el precio con el teclado: el formulario abre con el precio guardado y el foco vuelve al botón de la fila.
    await row.getByRole('button', { name: 'Cambiar: Consulta general' }).focus();
    await page.keyboard.press('Enter');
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
    // Hay un servicio, desactivado: la lista vacía dice dónde verlo y no que todavía no hay servicios.
    await page.getByText('No hay servicios activos. Para ver los desactivados, elegir Desactivados en Mostrar.').waitFor();
    assert.equal(await page.getByText('Todavía no hay servicios').count(), 0);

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
    await form.getByLabel('Código').fill('VIS-DOM');
    await form.getByLabel('Nombre').fill('Visita a domicilio');
    await form.getByLabel('Precio sugerido (L)').fill('500');
    await form.getByRole('button', { name: 'Crear servicio' }).click();
    await page.locator('tbody tr', { hasText: 'VIS-DOM' }).waitFor();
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

test('a 1024 px, con un código de 20 caracteres y un nombre largo, la tabla de servicios no se desborda', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 700));
    await page.waitForFunction(() => innerWidth === 1024);
    await api(page, 'services.create', {
      code: 'CIR-ORTOPEDICA-00001',
      name: 'Cirugía ortopédica de fractura de fémur con placa y tornillos en perro grande',
      priceCents: 99999999999999,
    });
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.locator('tbody tr', { hasText: 'CIR-ORTOPEDICA-00001' }).waitFor();
    const [scroll, client] = await page.locator('.table-wrap').evaluate((el) => [el.scrollWidth, el.clientWidth]);
    assert.ok(scroll <= client, `la tabla mide ${scroll} y cabe en ${client}`);
    const button = page.getByRole('button', { name: /^Desactivar: Cirugía/ });
    const [right, wrapRight] = await Promise.all([
      button.evaluate((el) => el.getBoundingClientRect().right),
      page.locator('.table-wrap').evaluate((el) => el.getBoundingClientRect().right),
    ]);
    assert.ok(right <= wrapRight, 'Desactivar se ve entero');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally {
    await app.close();
  }
});

test('la lista vacía dice por qué, Quitar filtros deja el cursor en la búsqueda y un fallo al recargar no pierde el foco', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    const bath = await api(page, 'services.create', { code: 'BAN-1', name: 'Baño medicado', priceCents: 30000 });
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();

    // Desactivados sin búsqueda: no hay nada que corregir en la búsqueda.
    const status = page.getByRole('combobox', { name: 'Mostrar' });
    await status.click();
    await page.getByRole('option', { name: 'Desactivados' }).click();
    await page.getByText('No hay servicios desactivados.').waitFor();
    assert.equal(await page.getByText('Probar con otra palabra').count(), 0);

    // Con búsqueda: Quitar filtros vuelve a Activos y deja el cursor en la búsqueda.
    const search = page.getByLabel('Buscar por nombre o código');
    await search.fill('cirugía');
    await page.getByText('Ningún servicio coincide con la búsqueda. Probar con otra palabra o mostrar Todos.').waitFor();
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();
    assert.equal(await search.evaluate((el) => el === document.activeElement), true, 'el foco queda en la búsqueda');
    assert.equal(await status.textContent(), 'Activos');

    // Si la lista no se puede volver a cargar después de Desactivar, el foco va al título y no se pierde.
    await fakeApiResponses(app, { 'services.list': { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' } });
    await page.getByRole('button', { name: 'Desactivar: Baño medicado' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Desactivar servicio' }).getByRole('button', { name: 'Desactivar' }).click();
    await page.getByText('No se pudo cargar la información.').waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('main h1'), null, { timeout: 5000 });
    await fakeApiResponses(app, {});
    await page.getByRole('button', { name: 'Intentar de nuevo' }).click();
    await page.getByText('No hay servicios activos. Para ver los desactivados, elegir Desactivados en Mostrar.').waitFor();
    assert.equal((await api(page, 'services.list', { status: 'inactive' })).rows[0].id, bath.id);
  } finally {
    await app.close();
  }
});

test('al cambiar el nombre de un servicio, la lista va a la página donde quedó si los filtros lo dejan ver', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    for (let i = 1; i <= 30; i += 1) {
      const n = String(i).padStart(2, '0');
      await api(page, 'services.create', { code: `S-${n}`, name: `Servicio ${n}`, priceCents: 1000 });
    }
    await page.evaluate(() => (location.hash = '#/inicio'));
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.getByText('Página 1 de 2').waitFor();

    // Sin filtros: "Visita a domicilio" queda después de los Servicio, en la página 2, y el foco sigue en su botón.
    await page.getByRole('button', { name: 'Cambiar: Servicio 01' }).click();
    const edit = page.getByRole('dialog', { name: 'Cambiar servicio' });
    await edit.getByLabel('Nombre').fill('Visita a domicilio');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.getByText('Página 2 de 2').waitFor();
    await page.locator('tbody tr', { hasText: 'Visita a domicilio' }).waitFor();
    await waitForFocus(page, 'Cambiar: Visita a domicilio');

    // Con una búsqueda que deja de encontrarlo: la búsqueda queda y la lista se queda en su página.
    await page.getByLabel('Buscar por nombre o código').fill('servicio');
    await page.getByText('Página 1 de 2').waitFor();
    await page.getByRole('button', { name: 'Cambiar: Servicio 02' }).click();
    await edit.getByLabel('Nombre').fill('Corte de uñas');
    await edit.getByRole('button', { name: 'Guardar' }).click();
    await page.locator('tbody tr', { hasText: 'Servicio 02' }).waitFor({ state: 'detached' });
    await page.locator('tbody tr', { hasText: 'Servicio 03' }).waitFor();
    assert.equal(await page.locator('tbody tr', { hasText: 'Corte de uñas' }).count(), 0);
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), 'servicio');
    await page.getByText('Página 1 de 2').waitFor();
    assert.deepEqual(errorLog(dataDir), []);
  } finally {
    await app.close();
  }
});

test('Productos, Servicios y Usuarios recuerdan cada una su búsqueda y su filtro, sin mezclarlas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await api(page, 'services.create', { code: 'BAN-1', name: 'Baño medicado', priceCents: 30000 });
    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    await page.getByLabel('Buscar por nombre o código').fill('baño');
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Todos' }).click();
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();

    await page.evaluate(() => (location.hash = '#/productos'));
    await waitForScreen(page, '#/productos', 'Productos');
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), '');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Activos');

    await page.evaluate(() => (location.hash = '#/usuarios'));
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    assert.equal(await page.getByLabel('Buscar por nombre o usuario').inputValue(), '');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Activos');

    await page.evaluate(() => (location.hash = '#/servicios'));
    await waitForScreen(page, '#/servicios', 'Servicios');
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), 'baño');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Todos');
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();
  } finally {
    await app.close();
  }
});
