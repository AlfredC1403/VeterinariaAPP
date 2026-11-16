import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeApiResponses, launchApp, tempDataDir, waitForScreen } from './helpers.js';

// Productos, Servicios y Usuarios usan la misma lista (ui/list-screen.js).

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

async function go(page, hash, title) {
  await page.evaluate((h) => (location.hash = h), hash);
  await waitForScreen(page, hash, title);
}

const isFocused = (locator) => locator.evaluate((el) => el === document.activeElement);

// count productos de Alimento y uno de Medicinas, Meloxicam, que por nombre va al final.
async function seedProducts(page, count) {
  for (const name of ['Medicinas', 'Alimento']) await api(page, 'categories.create', { name });
  await api(page, 'units.create', { name: 'libra' });
  const product = { unitId: 1, allowsFraction: false, tracksExpiry: false, costCents: 100, priceCents: 200 };
  for (let i = 1; i <= count; i += 1) {
    const n = String(i).padStart(2, '0');
    await api(page, 'products.create', { ...product, code: `ALI-${n}`, name: `Alimento ${n}`, categoryId: 2 });
  }
  await api(page, 'products.create', { ...product, code: 'MED-01', name: 'Meloxicam', categoryId: 1 });
}

async function chooseCategory(page, name) {
  await page.getByRole('combobox', { name: 'Categoría' }).click();
  await page.getByRole('option', { name }).click();
}

test('Productos, Servicios y Usuarios recuerdan cada una su búsqueda y su filtro, sin mezclarlas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await api(page, 'services.create', { code: 'BAN-1', name: 'Baño medicado', priceCents: 30000 });
    await go(page, '#/servicios', 'Servicios');
    await page.getByLabel('Buscar por nombre o código').fill('baño');
    await page.getByRole('combobox', { name: 'Mostrar' }).click();
    await page.getByRole('option', { name: 'Todos' }).click();
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();

    await go(page, '#/productos', 'Productos');
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), '');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Activos');

    await go(page, '#/usuarios', 'Usuarios');
    assert.equal(await page.getByLabel('Buscar por nombre o usuario').inputValue(), '');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Activos');

    await go(page, '#/servicios', 'Servicios');
    assert.equal(await page.getByLabel('Buscar por nombre o código').inputValue(), 'baño');
    assert.equal(await page.getByRole('combobox', { name: 'Mostrar' }).textContent(), 'Todos');
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();
  } finally {
    await app.close();
  }
});

test('Productos: mientras cargan las categorías, el filtro muestra que carga y Quitar filtros quita la categoría guardada', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await seedProducts(page, 20);
    await go(page, '#/productos', 'Productos');
    await chooseCategory(page, 'Alimento');
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor({ state: 'detached' });
    await go(page, '#/servicios', 'Servicios');

    await fakeApiResponses(app, { 'products.options': { hold: true } });
    await go(page, '#/productos', 'Productos');
    const category = page.getByRole('combobox', { name: 'Categoría' });
    assert.equal(await category.textContent(), 'Cargando categoría...');
    // Buscar antes de que lleguen las categorías filtra por la categoría guardada, y el filtro no dice otra cosa.
    await page.getByLabel('Buscar por nombre o código').fill('meloxicam');
    await page.getByText('Ningún producto coincide con la búsqueda o los filtros.').waitFor();
    assert.equal(await category.textContent(), 'Cargando categoría...');
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor();
    assert.equal(await category.textContent(), 'Todas las categorías');

    await fakeApiResponses(app, {});
    await category.click();
    await page.getByRole('option', { name: 'Medicinas' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await category.textContent(), 'Todas las categorías');
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor();
  } finally {
    await app.close();
  }
});

test('Productos: una categoría guardada que ya no está en la lista vuelve a Todas las categorías', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await seedProducts(page, 20);
    await go(page, '#/productos', 'Productos');
    await chooseCategory(page, 'Alimento');
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor({ state: 'detached' });
    await go(page, '#/servicios', 'Servicios');

    const onlyMedicines = { categories: [{ id: 1, name: 'Medicinas', active: true }], units: [] };
    await fakeApiResponses(app, { 'products.options': { ok: true, value: onlyMedicines } });
    await go(page, '#/productos', 'Productos');
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Categoría' }).textContent(), 'Todas las categorías');

    // La memoria también quedó en Todas: con Alimento de vuelta, no se vuelve a elegir sola.
    await fakeApiResponses(app, {});
    await go(page, '#/servicios', 'Servicios');
    await go(page, '#/productos', 'Productos');
    await page.locator('tbody tr', { hasText: 'MED-01' }).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Categoría' }).textContent(), 'Todas las categorías');
  } finally {
    await app.close();
  }
});

test('Productos y Usuarios: si la página guardada ya no existe, la lista va a la última y la recuerda', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await seedProducts(page, 30);
    const extraUsers = [];
    for (let i = 1; i <= 26; i += 1) {
      const user = { fullName: `Persona ${i}`, username: `persona${i}`, role: 'cajero', password: 'clave-123-x' };
      extraUsers.push((await api(page, 'users.create', user)).id);
    }
    const lists = [
      { hash: '#/productos', title: 'Productos', name: 'products', ids: [1, 2, 3, 4, 5, 6] },
      { hash: '#/usuarios', title: 'Usuarios', name: 'users', ids: extraUsers },
    ];
    for (const list of lists) {
      await go(page, list.hash, list.title);
      await page.getByRole('button', { name: 'Siguiente' }).click();
      await page.getByText('Página 2 de 2').waitFor();
      await go(page, '#/servicios', 'Servicios');
      for (const id of list.ids) await api(page, `${list.name}.setActive`, { id, active: false });

      await go(page, list.hash, list.title);
      await page.getByText('Página 1 de 1').waitFor();
      for (const id of list.ids) await api(page, `${list.name}.setActive`, { id, active: true });
      await go(page, '#/servicios', 'Servicios');
      await go(page, list.hash, list.title);
      await page.getByText('Página 1 de 2').waitFor();
    }
  } finally {
    await app.close();
  }
});

test('Usuarios: Quitar filtros deja el cursor en la búsqueda', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await go(page, '#/usuarios', 'Usuarios');
    const search = page.getByLabel('Buscar por nombre o usuario');
    await search.fill('nadie se llama así');
    await page.getByText('Ningún usuario coincide con la búsqueda.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Quitar filtros' }).click();
    await page.locator('tbody tr', { hasText: 'cajero' }).first().waitFor();
    assert.equal(await isFocused(search), true);
  } finally {
    await app.close();
  }
});

test('después de Intentar de nuevo, el foco va al título y no se pierde en la página', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await api(page, 'services.create', { code: 'BAN-1', name: 'Baño medicado', priceCents: 30000 });
    await fakeApiResponses(app, { 'services.list': { ok: false, code: 'unexpected', message: 'No se pudo completar la acción.' } });
    await go(page, '#/servicios', 'Servicios');
    await page.getByText('No se pudo cargar la información.', { exact: false }).waitFor();
    await fakeApiResponses(app, {});
    await page.getByRole('button', { name: 'Intentar de nuevo' }).click();
    await page.locator('tbody tr', { hasText: 'BAN-1' }).waitFor();
    assert.equal(await isFocused(page.locator('main h1')), true);
  } finally {
    await app.close();
  }
});
