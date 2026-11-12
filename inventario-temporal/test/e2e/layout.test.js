import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let productId;

// Nombres sin espacios, el peor caso para el encabezado y las tablas.
const LONG_BRANCH = 'SucursalConUnNombreMuyLargoSinEspaciosParaProbarElEncabezado';
const LONG_USER = 'MaríaFernandaRodríguezHernándezDeCastellanos Pérez';
const LONG_PRODUCT = 'Champúdermatológicoconclorhexidinaalcuatroporcientoparaperrosygatos';

const ROLES = [
  { username: 'caja', password: 'caja12345', admin: [], reports: false },
  { username: 'dueno', password: 'dueno12345', admin: ['catalogos'], reports: true },
  { username: 'super', password: 'super12345', admin: ['usuarios', 'sucursales', 'ajustes', 'catalogos', 'auditoria'], reports: true },
];

before(async () => {
  db = await createTestDatabase();
  const data = await seed(db.pool);
  server = await startServer(db.pool);
  browser = await chromium.launch();
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const created = await cashier.post('/api/products', {
    id: newId(),
    branchId: data.b1,
    name: 'Amoxicilina 500 mg con un nombre largo para probar el ancho',
    code: 'MED-001',
    categoryId: data.categoryId,
    unit: 'tableta',
    tracksExpiry: true,
    salePrice: '12.50',
  });
  productId = created.data.id;
  await cashier.post('/api/operations/entry', {
    id: newId(),
    branchId: data.b1,
    productId,
    quantity: '20',
    reason: 'Compra',
    lotCode: 'AMX-1',
    expiresOn: '2027-06-15',
  });
  const superadmin = client(server.baseUrl);
  await superadmin.login('super', 'super12345');
  const longBranch = (await superadmin.post('/api/branches', { name: LONG_BRANCH })).data;
  await superadmin.post('/api/users', {
    username: 'caja.larga',
    fullName: LONG_USER,
    role: 'cashier',
    branchId: longBranch.id,
    password: 'caja12345',
  });
  const longCashier = client(server.baseUrl);
  await longCashier.login('caja.larga', 'caja12345');
  await longCashier.post('/api/products', {
    id: newId(),
    branchId: longBranch.id,
    name: LONG_PRODUCT,
    code: 'CODIGOLARGOSINESPACIOS1234567890',
    categoryId: data.categoryId,
    unit: 'frasco',
    tracksExpiry: false,
    salePrice: '10.00',
  });
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function signIn(width, username, password) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill(username);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main h1').first().waitFor();
  return { context, page };
}

async function screenFits(page, hash) {
  await page.goto(`${server.baseUrl}/${hash}`);
  await page.locator('#main h1').first().waitFor();
  // Una pantalla puede cargar varias listas a la vez, como Categorías y unidades.
  await page.waitForFunction(() => !document.querySelector('#main .spinner'));
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}

for (const width of [1280, 390]) {
  for (const role of ROLES) {
    test(`${role.username} a ${width} px: las pantallas no se desbordan ni dan errores`, async () => {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.baseUrl);
      await page.getByLabel('Usuario').fill(role.username);
      await page.getByLabel('Contraseña').fill(role.password);
      await page.getByRole('button', { name: 'Entrar' }).click();
      await page.locator('#main h1').first().waitFor();

      const screens = [
        '#/inicio',
        '#/inventario',
        `#/producto/${productId}`,
        '#/movimientos',
        '#/ayuda',
        ...role.admin.map((t) => `#/admin/${t}`),
        ...(role.reports ? ['#/reportes', '#/reportes/detalle'] : []),
      ];
      for (const hash of screens) assert.equal(await screenFits(page, hash), true, `${hash} se desborda`);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

test('a 390 px los valores de Reportes se ven dentro de la tarjeta aunque una sucursal tenga un nombre largo', async () => {
  const { context, page } = await signIn(390, 'dueno', 'dueno12345');
  await page.goto(`${server.baseUrl}/#/reportes/detalle`);
  await page.getByRole('table', { name: 'Movimientos por sucursal' }).waitFor();
  const problems = await page.evaluate(() => {
    const found = [];
    for (const td of document.querySelectorAll('#main table.responsive td.num')) {
      const card = td.closest('.table-wrap').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(td);
      const value = range.getBoundingClientRect();
      if (value.left < card.left || value.right > card.right) found.push(`${td.dataset.label}: fuera de la tarjeta`);
      // El número con enlace va en la misma línea que su etiqueta, no debajo.
      const link = td.querySelector('.report-link');
      if (link) {
        const text = document.createRange();
        text.selectNodeContents(link);
        const gap = text.getBoundingClientRect().top - td.getBoundingClientRect().top;
        if (gap > 12) found.push(`${td.dataset.label}: el número queda ${Math.round(gap)} px abajo`);
      }
    }
    return found;
  });
  assert.deepEqual(problems, []);
  await context.close();
});

test('a 1280 px el menú lateral está siempre visible y no hay botón Menú', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 844 } });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  await nav.getByRole('link', { name: 'Inventario' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Menú', exact: true }).isVisible(), false);
  await nav.getByRole('link', { name: 'Movimientos' }).click();
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Movimientos' }).getAttribute('aria-current'), 'page');
  await context.close();
});

test('a 390 px el menú es un cajón que abre y cierra con el teclado y atrapa el foco', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const menu = page.getByRole('button', { name: 'Menú', exact: true });
  await menu.waitFor();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.equal(await nav.isVisible(), false);
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');

  await menu.focus();
  await page.keyboard.press('Enter');
  await nav.waitFor();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  const focusedIn = () => page.evaluate(() => document.getElementById('sidebar').contains(document.activeElement));
  assert.equal(await focusedIn(), true);
  // El foco da la vuelta dentro del menú en las dos direcciones.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await focusedIn(), true);
  }
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    assert.equal(await focusedIn(), true);
  }
  await page.keyboard.press('Escape');
  await nav.waitFor({ state: 'hidden' });
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-controls')), 'sidebar');

  // Elegir una pantalla con el teclado la abre y cierra el menú.
  await page.keyboard.press('Space');
  await nav.waitFor();
  await nav.getByRole('link', { name: 'Inventario' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Inventario', level: 1 }).waitFor();
  await nav.waitFor({ state: 'hidden' });

  // El botón X y el clic afuera también lo cierran.
  await menu.click();
  await page.getByRole('button', { name: 'Cerrar menú' }).click();
  await nav.waitFor({ state: 'hidden' });
  await menu.click();
  await nav.waitFor();
  await page.mouse.click(380, 600);
  await nav.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('un nombre largo sin espacios no hace crecer el encabezado y la tabla de inventario parte solo esa palabra', async () => {
  for (const width of [390, 1024, 1280]) {
    const { context, page } = await signIn(width, 'caja.larga', 'caja12345');
    const topbar = await page.locator('.topbar').evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(topbar <= 120, `a ${width} px el encabezado mide ${topbar} px`);
    await page.goto(`${server.baseUrl}/#/inventario`);
    await page.getByRole('link', { name: LONG_PRODUCT }).waitFor();
    const table = await page.locator('.table-wrap').evaluate((el) => ({ need: el.scrollWidth, have: el.clientWidth }));
    assert.ok(table.need <= table.have, `a ${width} px la tabla mide ${table.need} px en ${table.have} px`);
    // La categoría es una palabra corta y no se parte.
    const lines = await page
      .locator('td[data-label="Categoría"]', { hasText: 'Medicinas' })
      .first()
      .evaluate((td) => {
        const range = document.createRange();
        range.selectNodeContents(td);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
    assert.equal(lines, 1, `a ${width} px "Medicinas" se parte`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await context.close();
  }
});

test('en el celular el superadmin lee la sucursal elegida en el selector', async () => {
  for (const width of [320, 390, 414]) {
    const { context, page } = await signIn(width, 'super', 'super12345');
    const box = await page.evaluate(() => {
      const value = document.querySelector('.branch-slot .select-value');
      const tools = document.querySelector('.topbar-tools').getBoundingClientRect();
      const r = value.getBoundingClientRect();
      return {
        text: value.textContent,
        clipped: value.scrollWidth > value.clientWidth,
        overlaps: r.right > tools.left && r.left < tools.right && r.bottom > tools.top && r.top < tools.bottom,
      };
    });
    assert.equal(box.text, 'Sucursal A');
    assert.equal(box.clipped, false, `a ${width} px el nombre de la sucursal se corta`);
    assert.equal(box.overlaps, false, `a ${width} px el selector se monta sobre la sincronización`);
    await context.close();
  }
});

test('entre 1024 y 1279 px caben la tabla de usuarios y las fechas de Movimientos', async () => {
  for (const width of [1024, 1152, 1279]) {
    const { context, page } = await signIn(width, 'super', 'super12345');
    await page.goto(`${server.baseUrl}/#/admin/usuarios`);
    await page.getByRole('cell', { name: 'caja.larga' }).waitFor();
    const users = await page.locator('.table-wrap').evaluate((wrap) => {
      const edge = wrap.getBoundingClientRect().right;
      const buttons = [...wrap.querySelectorAll('button')].filter((b) => b.textContent === 'Contraseña');
      return { scrolls: wrap.scrollWidth > wrap.clientWidth, cut: buttons.some((b) => b.getBoundingClientRect().right > edge) };
    });
    assert.deepEqual(users, { scrolls: false, cut: false }, `usuarios a ${width} px`);

    await page.goto(`${server.baseUrl}/#/movimientos`);
    await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
    const dates = await page.locator('.toolbar .datepicker').evaluateAll((pickers) =>
      pickers.map((picker) => {
        const input = picker.querySelector('.datepicker-input');
        const style = getComputedStyle(input);
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const room = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const field = picker.closest('.field').getBoundingClientRect();
        const toggle = picker.querySelector('.datepicker-toggle').getBoundingClientRect();
        return {
          text: room >= ctx.measureText('2026-11-10').width && room >= ctx.measureText(input.placeholder).width,
          icon: toggle.right <= field.right + 0.5 && toggle.width > 0,
        };
      }),
    );
    const fits = { text: true, icon: true };
    assert.deepEqual(dates, [fits, fits], `fechas de Movimientos a ${width} px`);
    const toolbar = await page.locator('#main .toolbar').evaluate((bar) => {
      const edge = bar.getBoundingClientRect().right;
      return [...bar.querySelectorAll('.field')].every((f) => f.getBoundingClientRect().right <= edge + 0.5);
    });
    assert.equal(toolbar, true, `filtros de Movimientos cortados a ${width} px`);
    await context.close();
  }
});

test('al elegir una pantalla o un atajo desde el cajón, el foco queda en el contenido', async () => {
  const { context, page } = await signIn(390, 'caja', 'caja12345');
  const menu = page.getByRole('button', { name: 'Menú', exact: true });
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  const focusedId = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

  await menu.click();
  await nav.getByRole('link', { name: 'Movimientos' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
  await nav.waitFor({ state: 'hidden' });
  assert.equal(await focusedId(), 'main');

  await menu.click();
  await nav.getByRole('link', { name: 'Inventario' }).focus();
  await page.keyboard.press('Alt+E');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await nav.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await focusedId(), 'main');
  await context.close();
});

async function logoLoaded(page, selector) {
  return page.locator(selector).evaluate((img) => img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().width > 0);
}

for (const width of [1440, 1024, 390]) {
  test(`a ${width} px el logo oficial se ve en el inicio de sesión y en el menú, sin desbordar`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(server.baseUrl);
    await page.getByLabel('Usuario').waitFor();
    assert.equal(await logoLoaded(page, '.login-brand .brand-logo'), true);
    assert.equal(await page.locator('.login-brand').getByRole('img', { name: 'Veterinaria Castro' }).count(), 1);
    assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), '/favicon.svg');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await page.getByLabel('Usuario').fill('caja');
    await page.getByLabel('Contraseña').fill('caja12345');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.locator('#main h1').first().waitFor();
    const menu = page.getByRole('button', { name: 'Menú', exact: true });
    if (await menu.isVisible()) await menu.click();
    const home = page.locator('.sidebar').getByRole('link', { name: 'Veterinaria Castro', exact: true });
    await home.waitFor();
    assert.equal(await logoLoaded(page, '.sidebar .brand-logo'), true);
    // La tarjeta del logo cabe en el ancho del menú.
    const fits = await page.locator('.sidebar-brand .brand').evaluate((card) => {
      const bar = card.closest('.sidebar').getBoundingClientRect();
      const r = card.getBoundingClientRect();
      return r.left >= bar.left && r.right <= bar.right;
    });
    assert.equal(fits, true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    // El logo lleva a Inicio y se ve el foco al llegar con el teclado.
    await page.goto(`${server.baseUrl}/#/movimientos`);
    await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
    if (await menu.isVisible()) await menu.click();
    await home.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const outline = await home.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle);
    assert.equal(outline, 'solid');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Inicio', level: 1 }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('en pantallas bajas el logo del inicio de sesión se achica y Entrar queda a la vista', async () => {
  for (const [width, height] of [
    [1440, 900],
    [1366, 657],
    [1280, 609],
    [1093, 526],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await page.goto(server.baseUrl);
    await page.getByLabel('Usuario').waitFor();
    const bottoms = [];
    for (const control of [page.getByLabel('Usuario'), page.getByLabel('Contraseña'), page.getByRole('button', { name: 'Entrar' })]) {
      bottoms.push(await control.evaluate((el) => el.getBoundingClientRect().bottom));
    }
    assert.ok(
      bottoms.every((bottom) => bottom <= height),
      `a ${width}x${height} los controles terminan en ${bottoms.map(Math.round).join(', ')}`,
    );
    // En pantallas normales el logo conserva el tamaño aprobado.
    if (height > 704) assert.equal(await page.locator('.login-brand .brand').evaluate((el) => el.getBoundingClientRect().width), 320);
    await context.close();
  }
});

test('en el cajón la tarjeta del logo no tapa la X', async () => {
  for (const width of [320, 390, 1024]) {
    const { context, page } = await signIn(width, 'caja', 'caja12345');
    await page.getByRole('button', { name: 'Menú', exact: true }).click();
    const close = page.getByRole('button', { name: 'Cerrar menú' });
    await close.waitFor();
    // Esperar a que termine la animación del cajón antes de medir.
    await page.waitForFunction(() => {
      const r = document.getElementById('sidebar').getBoundingClientRect();
      return r.left === 0;
    });
    const onTop = await close.evaluate((button) => {
      const r = button.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const card = document.querySelector('.sidebar-brand .brand').getBoundingClientRect();
      return {
        hit: button.contains(hit),
        overlap: r.bottom > card.top && r.top < card.bottom && r.right > card.left && r.left < card.right,
      };
    });
    assert.deepEqual(onTop, { hit: true, overlap: false }, `a ${width} px`);
    await close.click();
    await page.getByRole('navigation', { name: 'Secciones' }).waitFor({ state: 'hidden' });
    await context.close();
  }
});
