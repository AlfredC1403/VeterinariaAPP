import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { client, createTestDatabase, newId, seed, startServer } from '../helpers.js';

let db;
let server;
let browser;
let productId;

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
    name: 'Vacuna antirrábica',
    code: 'VAC-001',
    categoryId: data.categoryId,
    unit: 'frasco',
    tracksExpiry: true,
    salePrice: '150.00',
  });
  productId = created.data.id;
});

after(async () => {
  await browser?.close();
  await server?.close();
  await db?.drop();
});

async function signIn(width, height = 844) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.baseUrl);
  await page.getByLabel('Usuario').fill('caja');
  await page.getByLabel('Contraseña').fill('caja12345');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('#main h1').first().waitFor();
  return { context, page, errors };
}

async function openOperations(page) {
  await page.goto(`${server.baseUrl}/#/movimientos`);
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).waitFor();
}

const focused = (page) =>
  page.evaluate(() => ({
    label: document.activeElement?.getAttribute('aria-label'),
    id: document.activeElement?.id,
    tag: document.activeElement?.tagName,
  }));

// El calendario queda a 16 px o más de cada borde y ni la página ni el fondo del modal
// se desplazan a lo ancho (si el calendario se saliera, el fondo del modal se correría para mostrarlo).
const popupFits = (page) =>
  page.locator('.datepicker-popup:not([hidden])').evaluate((popup) => {
    const r = popup.getBoundingClientRect();
    const viewport = document.documentElement.clientWidth;
    const scrollers = [document.documentElement, document.querySelector('.modal-backdrop')].filter(Boolean);
    return {
      inside: r.left >= 16 - 0.5 && r.right <= viewport - 16 + 0.5,
      scrolls: scrollers.some((el) => el.scrollWidth > el.clientWidth || el.scrollLeft > 0),
    };
  });

test('el icono de calendario va dentro del campo, tiene nombre y abre y cierra el calendario debajo del campo', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const from = page.locator('.toolbar .field').filter({ hasText: 'Desde' });
  const toggle = from.getByRole('button', { name: 'Abrir calendario de Desde' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.getByRole('button', { name: 'Calendario', exact: true }).count(), 0);

  const geometry = await from.locator('.datepicker').evaluate((root) => {
    const box = root.querySelector('.datepicker-control').getBoundingClientRect();
    const input = root.querySelector('input').getBoundingClientRect();
    const button = root.querySelector('button').getBoundingClientRect();
    return {
      inside: button.left >= box.left && button.right <= box.right + 0.5 && button.top >= box.top && button.bottom <= box.bottom + 0.5,
      rightOfInput: button.left >= input.right - 0.5,
      atRightEdge: Math.abs(box.right - button.right) < 1,
      width: button.width,
      height: button.height,
    };
  });
  assert.equal(geometry.inside, true, 'el icono está fuera del campo');
  assert.equal(geometry.rightOfInput, true);
  assert.equal(geometry.atRightEdge, true);
  assert.ok(geometry.width >= 44 && geometry.height >= 44, `área táctil ${geometry.width}x${geometry.height}`);

  await toggle.click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.match((await focused(page)).label, /^\d{4}-\d{2}-\d{2}$/);
  const below = await from.locator('.datepicker').evaluate((root) => {
    const box = root.querySelector('.datepicker-control').getBoundingClientRect();
    const popup = root.querySelector('.datepicker-popup').getBoundingClientRect();
    return { top: popup.top >= box.bottom, aligned: Math.abs(popup.left - box.left) < 1 };
  });
  assert.deepEqual(below, { top: true, aligned: true });

  await toggle.click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

  await toggle.click();
  await calendar.waitFor();
  await page.getByRole('heading', { name: 'Movimientos', level: 1 }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('la fecha se escribe directo y un clic en el texto no abre el calendario', async () => {
  const { context, page } = await signIn(1440);
  await openOperations(page);
  const input = page.getByRole('textbox', { name: 'Desde' });
  await input.click();
  assert.equal(await page.locator('.datepicker-popup:not([hidden])').count(), 0);
  await input.pressSequentially('2026-03-10');
  assert.equal(await input.inputValue(), '2026-03-10');
  assert.equal((await focused(page)).tag, 'INPUT');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('.toolbar .field-error').filter({ hasText: /\S/ }).count(), 0);

  await input.fill('2026-02-30');
  await page.keyboard.press('Tab');
  await page.getByText('La fecha 2026-02-30 no existe. Revisar el día y el mes.').waitFor();
  assert.equal(await input.getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('.toolbar .field').filter({ hasText: 'Desde' }).locator('.datepicker-control.invalid').count(), 1);

  await input.fill('10/03/2026');
  await page.keyboard.press('Tab');
  await page.getByText('Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.').waitFor();
  await context.close();
});

test('con el teclado: Alt+Flecha abajo abre, las flechas recorren los días, Enter elige y Esc devuelve el foco al campo', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const input = page.getByRole('textbox', { name: 'Hasta' });
  await input.fill('2026-03-10');
  await input.press('Alt+ArrowDown');
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  assert.equal((await focused(page)).label, '2026-03-10');
  assert.equal(await calendar.locator('[aria-pressed="true"]').getAttribute('aria-label'), '2026-03-10');

  await page.keyboard.press('ArrowRight');
  assert.equal((await focused(page)).label, '2026-03-11');
  await page.keyboard.press('ArrowDown');
  assert.equal((await focused(page)).label, '2026-03-18');
  await page.keyboard.press('PageDown');
  assert.equal((await focused(page)).label, '2026-04-18');
  await calendar.getByText('abril 2026').waitFor();
  await page.keyboard.press('Enter');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2026-04-18');
  assert.equal((await focused(page)).id, await input.getAttribute('id'));

  await input.press('Alt+ArrowDown');
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal((await focused(page)).id, await input.getAttribute('id'));
  assert.equal(await input.inputValue(), '2026-04-18');

  // Tab pasa por Borrar y Hoy; el siguiente sale del calendario y lo cierra.
  await input.press('Alt+ArrowDown');
  await calendar.waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Borrar');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await calendar.waitFor({ state: 'hidden' });

  // Tab desde el campo llega al icono y Enter lo abre.
  await input.focus();
  await page.keyboard.press('Tab');
  assert.equal((await focused(page)).label, 'Abrir calendario de Hasta');
  await page.keyboard.press('Enter');
  await calendar.waitFor();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a 320 px el calendario no se sale de la pantalla en Movimientos ni en el formulario de entrada', async () => {
  const { context, page, errors } = await signIn(320);
  await openOperations(page);
  for (const label of ['Desde', 'Hasta']) {
    const field = page.locator('.toolbar .field').filter({ hasText: label });
    await field.getByRole('button', { name: `Abrir calendario de ${label}` }).click();
    assert.deepEqual(await popupFits(page), { inside: true, scrolls: false }, label);
    await page.keyboard.press('Escape');
  }

  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  await entry.waitFor();
  await entry.getByRole('button', { name: 'Abrir calendario de Fecha de vencimiento' }).click();
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor();
  assert.deepEqual(await popupFits(page), { inside: true, scrolls: false }, 'formulario de entrada');

  // Esc cierra solo el calendario; el formulario sigue abierto.
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor({ state: 'hidden' });
  assert.equal(await entry.isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

// Dónde quedó el calendario abierto respecto del modal, del título y del campo que lo abrió.
const popupInModal = (page) =>
  page.locator('.datepicker-popup:not([hidden])').evaluate((popup) => {
    const r = popup.getBoundingClientRect();
    const modal = popup.closest('.modal').getBoundingClientRect();
    const title = popup.closest('.modal').querySelector('.modal-head h2').getBoundingClientRect();
    const input = popup.closest('.datepicker').querySelector('.datepicker-control').getBoundingClientRect();
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return {
      inside: r.top >= modal.top - 0.5 && r.bottom <= modal.bottom + 0.5 && r.left >= modal.left - 0.5 && r.right <= modal.right + 0.5,
      onScreen: r.top >= 0 && r.bottom <= document.documentElement.clientHeight,
      titleVisible: title.top >= 0 && !overlaps(r, title),
      coversField: overlaps(r, input),
    };
  });

test('en Registrar entrada y Registrar salida el calendario queda dentro del modal sin cortar el título', async () => {
  const cashier = client(server.baseUrl);
  await cashier.login('caja', 'caja12345');
  const stocked = await cashier.post('/api/operations/entry', {
    id: newId(),
    productId,
    quantity: '3',
    reason: 'Compra',
    expiresOn: '2030-01-31',
  });
  assert.equal(stocked.status, 201, JSON.stringify(stocked.data));
  for (const [width, height] of [
    [1280, 900],
    [1280, 720],
    [390, 844],
  ]) {
    const { context, page, errors } = await signIn(width, height);
    const desktop = width > 600;
    const cases = [
      { from: `/#/producto/${productId}`, button: 'Registrar salida', dialog: /Registrar salida/ },
      { from: '/#/inicio', button: 'Registrar salida', dialog: /Registrar salida/ },
      { from: `/#/producto/${productId}`, button: 'Registrar entrada', dialog: /Registrar entrada/ },
    ];
    for (const { from, button, dialog } of cases) {
      const name = `${width}x${height} ${button} desde ${from.split('/')[1]}`;
      await page.goto(`${server.baseUrl}${from}`);
      await page.locator('#main h1').first().waitFor();
      await page.getByRole('button', { name: button }).first().click();
      const modal = page.getByRole('dialog', { name: dialog });
      await modal.waitFor();
      await modal.getByRole('button', { name: 'Abrir calendario de Fecha de la operación' }).click();
      await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor();
      const where = await popupInModal(page);
      assert.equal(where.inside, true, `${name}: se sale del modal`);
      assert.equal(where.onScreen, true, `${name}: se sale de la pantalla`);
      assert.equal(where.titleVisible, true, `${name}: tapa o corta el título`);
      // En escritorio hay lugar al lado; a 390 px no, y se sube encima del campo dentro del modal.
      if (desktop) assert.equal(where.coversField, false, `${name}: tapa el campo`);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'detached' });
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('en el formulario de entrada el día elegido queda en Fecha de vencimiento', async () => {
  const { context, page, errors } = await signIn(1440);
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  const input = entry.getByRole('textbox', { name: /Fecha de vencimiento/ });
  await input.fill('2027-01-31');
  await entry.getByRole('button', { name: 'Abrir calendario de Fecha de vencimiento' }).click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.getByRole('button', { name: '2027-01-15' }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2027-01-15');
  assert.equal(await entry.isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

async function openEntry(page) {
  await page.goto(`${server.baseUrl}/#/producto/${productId}`);
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  const entry = page.getByRole('dialog', { name: /Registrar entrada/ });
  await entry.waitFor();
  return entry;
}

const title = (page) => page.locator('.datepicker-popup:not([hidden]) .datepicker-title [aria-live]').textContent();

test('Esc con el foco en el icono cierra solo el calendario; el formulario de entrada sigue abierto', async () => {
  const { context, page, errors } = await signIn(1440);
  const entry = await openEntry(page);
  const toggle = entry.getByRole('button', { name: 'Abrir calendario de Fecha de vencimiento' });
  await toggle.click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  await toggle.focus();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await entry.isVisible(), true);
  assert.equal((await focused(page)).tag, 'INPUT');
  assert.deepEqual(errors, []);
  await context.close();
});

test('con el mouse se llega a una fecha de 2029 desde la vista de meses, y Hoy y Borrar llenan o vacían el campo', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const input = page.getByRole('textbox', { name: 'Desde' });
  await input.fill('2026-11-10');
  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  assert.equal(await calendar.getByRole('button', { name: 'Mes anterior' }).count(), 1);
  assert.equal(await calendar.getByRole('button', { name: 'Mes siguiente' }).count(), 1);
  assert.equal(await calendar.locator('[role="grid"]').count(), 0);
  await calendar.getByRole('button', { name: /noviembre 2026/ }).click();
  assert.equal(await title(page), '2026');
  assert.equal(
    await calendar
      .getByRole('button', { name: /^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) 2026$/ })
      .count(),
    12,
  );
  assert.equal(await calendar.locator('[aria-pressed="true"]').getAttribute('aria-label'), 'noviembre 2026');
  for (let i = 0; i < 3; i += 1) await calendar.getByRole('button', { name: 'Año siguiente' }).click();
  assert.equal(await title(page), '2029');
  await calendar.getByRole('button', { name: 'Año anterior' }).click();
  await calendar.getByRole('button', { name: 'Año siguiente' }).click();
  await calendar.getByRole('button', { name: 'junio 2029' }).click();
  assert.equal(await title(page), 'junio 2029');
  await calendar.getByRole('button', { name: '2029-06-15' }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2029-06-15');

  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  await calendar.getByRole('button', { name: 'Borrar' }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '');
  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  const today = await calendar.locator('[aria-current="date"]').getAttribute('aria-label');
  await calendar.getByRole('button', { name: 'Hoy' }).click();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), today);
  assert.deepEqual(errors, []);
  await context.close();
});

test('con el teclado: Shift+Av Pág cambia de año y la vista de meses se recorre con flechas, Enter y Esc', async () => {
  const { context, page, errors } = await signIn(1440);
  await openOperations(page);
  const input = page.getByRole('textbox', { name: 'Hasta' });
  await input.fill('2026-11-30');
  await input.press('Alt+ArrowDown');
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  await page.keyboard.press('Shift+PageDown');
  await page.keyboard.press('Shift+PageDown');
  assert.equal((await focused(page)).label, '2028-11-30');
  await page.keyboard.press('Shift+PageUp');
  assert.equal((await focused(page)).label, '2027-11-30');

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  assert.match((await focused(page)).tag, /BUTTON/);
  await page.keyboard.press('Enter');
  assert.equal((await focused(page)).label, 'noviembre 2027');
  await page.keyboard.press('ArrowDown');
  assert.equal((await focused(page)).label, 'febrero 2028');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('PageDown');
  assert.equal((await focused(page)).label, 'enero 2029');
  await page.keyboard.press('Escape');
  assert.equal(await calendar.isVisible(), true, 'Esc en la vista de meses vuelve a los días');
  assert.equal((await focused(page)).label, '2029-01-29');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal((await focused(page)).label, '2029-02-28');
  await page.keyboard.press('Enter');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2029-02-28');
  assert.deepEqual(errors, []);
  await context.close();
});

test('escribir en el campo con el calendario abierto lo cierra', async () => {
  const { context, page } = await signIn(1440);
  await openOperations(page);
  await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
  const calendar = page.getByRole('dialog', { name: 'Elegir fecha' });
  await calendar.waitFor();
  const input = page.getByRole('textbox', { name: 'Desde' });
  await input.click();
  await page.keyboard.type('2');
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await input.inputValue(), '2');
  assert.equal((await focused(page)).tag, 'INPUT');
  await context.close();
});

test('después de un clic en el campo, Alt+Flecha abajo deja el anillo de foco visible en el día', async () => {
  const { context, page } = await signIn(1440);
  await openOperations(page);
  const input = page.getByRole('textbox', { name: 'Desde' });
  await input.click();
  await page.keyboard.press('Alt+ArrowDown');
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor();
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return { style: style.outlineStyle, width: style.outlineWidth, day: document.activeElement.classList.contains('datepicker-day') };
  });
  assert.deepEqual(outline, { style: 'solid', width: '3px', day: true });
  await context.close();
});

test('el título del mes cabe en un renglón y las flechas de mes miden 44 px, a 320 y a 1440 px', async () => {
  for (const width of [320, 1440]) {
    const { context, page } = await signIn(width);
    await openOperations(page);
    await page.getByRole('textbox', { name: 'Desde' }).fill('2026-09-10');
    await page.getByRole('button', { name: 'Abrir calendario de Desde' }).click();
    const head = await page.locator('.datepicker-popup:not([hidden]) .datepicker-head').evaluate((el) => {
      const text = el.querySelector('.datepicker-title [aria-live]');
      return {
        oneLine: text.getClientRects().length === 1,
        text: text.textContent,
        navs: [...el.querySelectorAll('.datepicker-nav')].map(
          (b) => b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44,
        ),
      };
    });
    assert.deepEqual(head, { oneLine: true, text: 'septiembre 2026', navs: [true, true] }, `${width} px`);
    assert.deepEqual(await popupFits(page), { inside: true, scrolls: false }, `${width} px`);
    await context.close();
  }
});

test('una fecha pegada con espacios queda completa y se aplica al filtro', async () => {
  const { context, page } = await signIn(1440);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openOperations(page);
  await page.evaluate(() => navigator.clipboard.writeText('  2026-11-10 '));
  const input = page.getByRole('textbox', { name: 'Desde' });
  await input.click();
  const request = page.waitForRequest((r) => r.url().includes('/api/operations') && r.url().includes('from=2026-11-10'));
  await page.keyboard.press('Control+V');
  assert.equal(await input.inputValue(), '2026-11-10');
  await page.keyboard.press('Tab');
  await request;
  assert.equal(await page.locator('.toolbar .field-error').filter({ hasText: /\S/ }).count(), 0);
  await context.close();
});

test('el calendario se vuelve a acomodar al cambiar el ancho de la ventana', async () => {
  const { context, page, errors } = await signIn(320);
  const entry = await openEntry(page);
  await entry.getByRole('button', { name: 'Abrir calendario de Fecha de vencimiento' }).click();
  await page.getByRole('dialog', { name: 'Elegir fecha' }).waitFor();
  // Solo cuenta el corrimiento a lo ancho: dentro del modal también puede subir para no salirse.
  const shiftX = () => parseFloat(document.querySelector('.datepicker-popup:not([hidden])')?.style.translate || '0');
  // Funciones y no texto: la política de seguridad de la página no deja evaluar texto como código.
  const centered = () => parseFloat(document.querySelector('.datepicker-popup:not([hidden])')?.style.translate || '0') === 0;
  const shifted = () => parseFloat(document.querySelector('.datepicker-popup:not([hidden])')?.style.translate || '0') !== 0;
  assert.notEqual(await page.evaluate(shiftX), 0, 'a 320 px se corre a la izquierda');
  await page.setViewportSize({ width: 600, height: 844 });
  await page.waitForFunction(centered);
  assert.deepEqual(await popupFits(page), { inside: true, scrolls: false });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.waitForFunction(shifted);
  assert.deepEqual(await popupFits(page), { inside: true, scrolls: false });
  assert.deepEqual(errors, []);
  await context.close();
});
