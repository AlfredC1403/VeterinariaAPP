import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { errorLog, launchApp, prepareDataDir, tempDataDir, waitForScreen } from './helpers.js';
import { itemKey } from '../../src/renderer/js/shared/items.js';
import { catalogKey } from '../../src/renderer/js/shared/catalog.js';

const SEARCH_LIMIT_MS = 500;

const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

const panel = (page, title) => page.locator('section.panel', { has: page.getByRole('heading', { name: title }) });

// Filas de la auditoría de un registro, de la más antigua a la más nueva, con lo que cambió.
async function auditOf(page, entity, targetName) {
  const { rows } = await api(page, 'audit.list', { pageSize: 50 });
  return rows
    .filter((r) => r.entity === entity && r.targetName === targetName)
    .reverse()
    .map((r) => ({ action: r.action, user: r.userName, before: r.before, after: r.after }));
}

test('Fase 3: crear, cambiar y desactivar categorías, unidades, productos y servicios, con su auditoría', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    // Categorías y unidades por pantalla: agregar, cambiar el nombre y desactivar.
    await page.getByRole('link', { name: 'Categorías y unidades' }).click();
    await waitForScreen(page, '#/categorias-y-unidades', 'Categorías y unidades');
    const categories = panel(page, 'Categorías');
    const units = panel(page, 'Unidades');
    for (const name of ['Alimento', 'Juguetes']) {
      await categories.getByLabel('Nueva categoría').fill(name);
      await categories.getByLabel('Nueva categoría').press('Enter');
      await categories.locator('tbody tr', { hasText: name }).waitFor();
    }
    for (const name of ['lb', 'caja']) {
      await units.getByLabel('Nueva unidad').fill(name);
      await units.getByLabel('Nueva unidad').press('Enter');
      await units.locator('tbody td', { hasText: new RegExp(`^${name}$`) }).waitFor();
    }
    for (const [list, from, to] of [
      [units, 'lb', 'libra'],
      [categories, 'Alimento', 'Alimentos'],
    ]) {
      await list.getByRole('button', { name: `Cambiar nombre: ${from}` }).click();
      const rename = page.getByRole('dialog', { name: 'Cambiar nombre' });
      await rename.getByLabel('Nombre').fill(to);
      await rename.getByLabel('Nombre').press('Enter');
      await page.locator('.toast', { hasText: 'Nombre cambiado.' }).last().waitFor();
      await list.locator('tbody td', { hasText: new RegExp(`^${to}$`) }).waitFor();
    }
    for (const [list, name, noun] of [
      [categories, 'Juguetes', 'Categoría'],
      [units, 'caja', 'Unidad'],
    ]) {
      await list.getByRole('button', { name: `Desactivar: ${name}` }).click();
      await page
        .getByRole('dialog', { name: `Desactivar ${noun.toLowerCase()}` })
        .getByRole('button', { name: 'Desactivar' })
        .click();
      await page.locator('.toast', { hasText: `${noun} desactivada.` }).waitFor();
    }

    const options = await api(page, 'products.options', {});
    assert.deepEqual(
      options.categories.map((c) => c.name),
      ['Alimentos'],
    );
    assert.deepEqual(
      options.units.map((u) => u.name),
      ['libra'],
    );
    assert.deepEqual(
      (await auditOf(page, 'unit', 'libra')).map((r) => [r.action, r.before, r.after]),
      [
        ['unit_created', null, { name: 'lb', active: true }],
        ['unit_updated', { name: 'lb', active: true }, { name: 'libra', active: true }],
      ],
    );
    assert.deepEqual(
      (await auditOf(page, 'category', 'Alimentos')).map((r) => [r.action, r.before, r.after]),
      [
        ['category_created', null, { name: 'Alimento', active: true }],
        ['category_updated', { name: 'Alimento', active: true }, { name: 'Alimentos', active: true }],
      ],
    );
    assert.deepEqual(
      (await auditOf(page, 'category', 'Juguetes')).map((r) => r.action),
      ['category_created', 'category_deactivated'],
    );
    assert.deepEqual(
      (await auditOf(page, 'unit', 'caja')).map((r) => [r.action, r.before, r.after]),
      [
        ['unit_created', null, { name: 'caja', active: true }],
        ['unit_deactivated', { name: 'caja', active: true }, { name: 'caja', active: false }],
      ],
    );

    // Producto con saco: el costo y los precios llevan decimales, y cada cambio queda con el valor anterior y el nuevo.
    const product = await api(page, 'products.create', {
      code: 'ALI-001',
      name: 'Concentrado para cerdo',
      categoryId: options.categories[0].id,
      unitId: options.units[0].id,
      allowsFraction: true,
      tracksExpiry: false,
      costCents: 850,
      priceCents: 1100,
    });
    const withSack = await api(page, 'saleUnits.create', {
      itemId: product.id,
      name: 'Saco de 100 libras',
      factorMilli: 100000,
      priceCents: 95000,
    });
    const sack = withSack.saleUnits[0];
    await api(page, 'saleUnits.update', { id: sack.id, name: sack.name, factorMilli: sack.factorMilli, priceCents: 98050 });
    await api(page, 'products.update', { ...product, costCents: 925, priceCents: 1275 });
    // Guardar sin cambios no deja otra fila.
    await api(page, 'products.update', { ...product, costCents: 925, priceCents: 1275 });

    // Servicio: crear, cambiar el precio sugerido y desactivar.
    const service = await api(page, 'services.create', { code: 'SRV-001', name: 'Consulta general', priceCents: 25050 });
    await api(page, 'services.update', { ...service, priceCents: 30000 });
    await api(page, 'services.setActive', { id: service.id, active: false });
    const services = await api(page, 'services.list', { search: 'consulta' });
    assert.equal(services.total, 0);
    assert.equal((await api(page, 'services.list', { search: 'srv-001', status: 'inactive' })).total, 1);

    // La cantidad mínima no es de cada producto: es una sola para la sucursal, en Configuración, y también se audita.
    const settings = await api(page, 'settings.branch', {});
    await api(page, 'settings.update', { ...settings, minQuantityMilli: 5500 });

    // Desactivar el producto por pantalla. Otro producto activo deja ver que la búsqueda ya se aplicó.
    await api(page, 'products.create', {
      ...product,
      code: 'ALI-002',
      name: 'Concentrado para perro',
      costCents: 1000,
      priceCents: 1500,
    });
    await page.getByRole('link', { name: 'Productos', exact: true }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    await page.getByLabel('Buscar por nombre o código').fill('cerdo');
    await page.locator('tbody tr', { hasText: 'ALI-002' }).waitFor({ state: 'detached' });
    await page.getByRole('link', { name: 'Concentrado para cerdo' }).click();
    await waitForScreen(page, `#/productos/${product.id}`, 'Concentrado para cerdo');
    await page.getByRole('button', { name: 'Desactivar producto' }).click();
    await page.getByRole('dialog', { name: 'Desactivar producto' }).getByRole('button', { name: 'Desactivar producto' }).click();
    await page.locator('.toast', { hasText: 'Producto desactivado.' }).waitFor();
    await page.getByRole('link', { name: 'Volver a Productos' }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    await page.getByText('Ningún producto coincide').waitFor();

    // Deja de aparecer en la búsqueda de activos, por nombre y por código, y se encuentra entre los desactivados.
    for (const search of ['cerdo', 'ali-001']) {
      assert.equal((await api(page, 'products.list', { search })).total, 0, search);
      const inactive = await api(page, 'products.list', { search, status: 'inactive' });
      assert.deepEqual(
        inactive.rows.map((r) => [r.code, r.active, r.costCents, r.priceCents]),
        [['ALI-001', false, 925, 1275]],
        search,
      );
    }
    const kept = await api(page, 'products.get', { id: product.id });
    assert.deepEqual(
      kept.saleUnits.map((s) => [s.name, s.priceCents, s.active]),
      [['Saco de 100 libras', 98050, true]],
    );

    // El historial se conserva completo después de desactivar.
    assert.deepEqual(await auditOf(page, 'product', 'Concentrado para cerdo'), [
      {
        action: 'product_created',
        user: 'Administrador',
        before: null,
        after: {
          code: 'ALI-001',
          name: 'Concentrado para cerdo',
          categoryName: 'Alimentos',
          unitName: 'libra',
          allowsFraction: true,
          tracksExpiry: false,
          costCents: 850,
          priceCents: 1100,
        },
      },
      {
        action: 'sale_unit_created',
        user: 'Administrador',
        before: null,
        after: { saleUnitName: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000, active: true, productUnitName: 'libra' },
      },
      {
        action: 'sale_unit_updated',
        user: 'Administrador',
        before: { saleUnitName: 'Saco de 100 libras', priceCents: 95000, productUnitName: 'libra' },
        after: { saleUnitName: 'Saco de 100 libras', priceCents: 98050, productUnitName: 'libra' },
      },
      {
        action: 'product_updated',
        user: 'Administrador',
        before: { costCents: 850, priceCents: 1100 },
        after: { costCents: 925, priceCents: 1275 },
      },
      { action: 'product_deactivated', user: 'Administrador', before: { active: true }, after: { active: false } },
    ]);
    assert.deepEqual(await auditOf(page, 'service', 'Consulta general'), [
      {
        action: 'service_created',
        user: 'Administrador',
        before: null,
        after: { code: 'SRV-001', name: 'Consulta general', priceCents: 25050 },
      },
      { action: 'service_updated', user: 'Administrador', before: { priceCents: 25050 }, after: { priceCents: 30000 } },
      { action: 'service_deactivated', user: 'Administrador', before: { active: true }, after: { active: false } },
    ]);
    const { rows } = await api(page, 'audit.list', { action: 'settings_updated' });
    assert.deepEqual(
      rows.map((r) => [r.before, r.after]),
      [[{ minQuantityMilli: null }, { minQuantityMilli: 5500 }]],
    );

    // En la pantalla Auditoría se ve el producto desactivado con su nombre.
    await page.getByRole('link', { name: 'Auditoría' }).click();
    await waitForScreen(page, '#/auditoria', 'Auditoría');
    await page.locator('tbody tr', { hasText: 'Producto desactivado' }).filter({ hasText: 'Concentrado para cerdo' }).waitFor();
  } finally {
    await app.close();
  }
  assert.deepEqual(errorLog(dataDir), []);
  // Los productos no tienen una columna de mínimo propia.
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    const columns = db.prepare('PRAGMA table_info(items)').all();
    assert.deepEqual(
      columns.filter((c) => /min/i.test(c.name)),
      [],
    );
  } finally {
    db.close();
  }
});

const NAMES = ['Concentrado', 'Vacuna', 'Champú', 'Collar', 'Desparasitante'];

// Carga los productos directo en la base, como los dejaría la pantalla: así la prueba mide la búsqueda y no la carga.
function seedCatalog(dataDir, count) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  try {
    const at = new Date().toISOString();
    db.transaction(() => {
      db.prepare('INSERT INTO categories (name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
        'Varios',
        catalogKey('Varios'),
        at,
        at,
      );
      db.prepare('INSERT INTO units (name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
        'unidad',
        catalogKey('unidad'),
        at,
        at,
      );
      const insert = db.prepare(
        `INSERT INTO items (kind, code, code_key, name, name_key, category_id, unit_id, allows_fraction, tracks_expiry,
           cost_cents, price_cents, created_at, updated_at)
         VALUES ('product', ?, ?, ?, ?, 1, 1, 0, 0, 100, 250, ?, ?)`,
      );
      for (let i = 1; i <= count; i += 1) {
        const code = `P-${String(i).padStart(4, '0')}`;
        const name = `${NAMES[i % NAMES.length]} ${i}`;
        insert.run(code, itemKey(code), name, itemKey(name), at, at);
      }
    })();
  } finally {
    db.close();
  }
}

test('Fase 3: con 500 productos, la búsqueda por nombre y por código responde en menos de medio segundo', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir);
  seedCatalog(dataDir, 500);
  const { app, page } = await launchApp(dataDir);
  try {
    const searches = [
      ['nombre', 'vacuna', 100],
      ['nombre sin tilde', 'champu', 100],
      ['nombre exacto', 'Collar 438', 1],
      ['código', 'p-0437', 1],
      ['parte del código', 'P-04', 100],
      ['sin resultados', 'zzz', 0],
    ];
    const results = await page.evaluate(async (list) => {
      const out = [];
      for (const [label, search] of list) {
        const start = performance.now();
        const response = await window.api.call('products.list', { search });
        out.push({ label, ms: performance.now() - start, total: response.value?.total, rows: response.value?.rows.length });
      }
      return out;
    }, searches);
    for (const [i, [label, , total]] of searches.entries()) {
      const r = results[i];
      t.diagnostic(`${label}: ${r.ms.toFixed(1)} ms, ${r.total} resultados`);
      assert.equal(r.total, total, label);
      assert.equal(r.rows, Math.min(total, 25), label);
      assert.ok(r.ms < SEARCH_LIMIT_MS, `${label}: ${r.ms.toFixed(1)} ms`);
    }

    // La pantalla encuentra por código uno de los 500.
    await page.getByRole('link', { name: 'Productos', exact: true }).click();
    await waitForScreen(page, '#/productos', 'Productos');
    await page.getByText('1 a 25 de 500').waitFor();
    await page.getByLabel('Buscar por nombre o código').fill('P-0437');
    await page.locator('tbody tr', { hasText: 'P-0437' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1);
  } finally {
    await app.close();
  }
  assert.deepEqual(errorLog(dataDir), []);
});
