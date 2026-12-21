// Datos largos y lista de pantallas por puesto, para las pruebas de equipos y de teclado y contraste (Fase 13).
import assert from 'node:assert/strict';
import { api, goTo, readDb, signIn, signOut, waitForScreen } from './helpers.js';

const uuid = () => crypto.randomUUID();

// Textos al máximo que admite cada campo: el nombre de producto, servicio, cliente y persona llega a 80 caracteres.
const LONG_NAME = 'Alimento balanceado premium para perro adulto de raza grande sabor pollo y arroz 5';
const LONG_CATEGORY = 'Medicamentos veterinarios de uso controlado con receta médica';
const LONG_REASON = 'Compra de materiales de limpieza y desinfección para el consultorio y la sala de espera '.repeat(3).trim();
// L 999,999,999.99.
const BIG_CENTS = 99_999_999_999;

const fit = (text, max) => text.slice(0, max).trimEnd();

// Un monto común al lado de los de L 999,999,999.99: L 12,345.67.
const SMALL_CENTS = 1_234_567;

// 55 productos, servicios, clientes y ventas (una a crédito y una anulada) con nombres de 80 caracteres y montos de
// L 999,999,999.99: listas de 25 y 50 filas y sumas del día apenas sobre mil millones, lo más alto que muestra una sucursal.
// El primer producto se vende a ese precio y el segundo vale eso en existencia.
export async function seedLongData(page) {
  const category = await api(page, 'categories.create', { name: fit(LONG_CATEGORY, 60) });
  const unit = await api(page, 'units.create', { name: 'presentación de cuarenta libras' });
  const products = [];
  for (let i = 1; i <= 55; i += 1) {
    const n = String(i).padStart(3, '0');
    products.push(
      await api(page, 'products.create', {
        code: `ALIMENTO-PREMIUM-${n}`,
        name: fit(`${LONG_NAME.slice(0, 76)} ${n}`, 80),
        categoryId: category.id,
        unitId: unit.id,
        allowsFraction: true,
        tracksExpiry: i % 2 === 0,
        costCents: i === 2 ? BIG_CENTS - 1 : SMALL_CENTS - 1,
        priceCents: i <= 2 ? BIG_CENTS : SMALL_CENTS,
      }),
    );
  }
  // Los primeros vencen en 10 días: salen en Por vencer y en los avisos de Inventario.
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  for (const [i, product] of products.entries()) {
    await api(page, 'inventory.entry', {
      id: uuid(),
      itemId: product.id,
      quantityMilli: i === 1 ? 1_000 : 100_000,
      unitCostCents: product.costCents,
      ...(product.tracksExpiry ? { expiresOn: i < 10 ? soon : '2099-12-31' } : {}),
    });
  }
  // El historial del primer producto llega a 55 movimientos.
  for (let i = 1; i <= 53; i += 1) {
    await api(page, 'inventory.entry', { id: uuid(), itemId: products[0].id, quantityMilli: 1_000, unitCostCents: SMALL_CENTS - 1 });
  }
  await api(page, 'inventory.adjust', {
    id: uuid(),
    itemId: products[0].id,
    quantityMilli: 500,
    direction: 'out',
    reason: 'lost',
    note: LONG_REASON,
  });
  for (let i = 1; i <= 55; i += 1) {
    const n = String(i).padStart(3, '0');
    await api(page, 'services.create', {
      code: `SERVICIO-ESPECIA-${n}`,
      name: fit(`Consulta ${LONG_NAME}`, 76) + ` ${n}`,
      priceCents: i === 1 ? BIG_CENTS : SMALL_CENTS,
    });
  }
  const customers = [];
  for (let i = 1; i <= 55; i += 1) {
    const n = String(i).padStart(3, '0');
    customers.push(
      await api(page, 'customers.create', {
        name: fit(`María Fernanda de los Ángeles Castro Hernández de la Colonia Kennedy Sur ${n}`, 80),
        identity: `0801-1990-${String(10000 + i)}`,
        phone: `+504 9999-99${String(i).padStart(2, '0')}`,
        creditLimitCents: BIG_CENTS,
      }),
    );
  }
  const line = (product) => ({ itemId: product.id, saleUnitId: null, quantityMilli: 1000, priceCents: product.priceCents, discount: null });
  const sell = (lines, extra = {}) =>
    api(page, 'sales.create', { id: uuid(), lines, totalDiscount: null, payments: [], cashReceivedCents: null, ...extra });
  await sell([line(products[0])], { payments: [{ method: 'cash', amountCents: BIG_CENTS }] });
  for (let i = 0; i < 51; i += 1) {
    await sell([line(products[2 + (i % 5)]), line(products[3 + (i % 5)])], {
      payments: [{ method: 'cash', amountCents: 2 * SMALL_CENTS }],
    });
  }
  await sell([line(products[2])], { credit: { customerId: customers[0].id, overLimitAccepted: true } });
  const voided = await sell([line(products[3])], { payments: [{ method: 'card', amountCents: SMALL_CENTS }] });
  await api(page, 'sales.void', { id: uuid(), saleId: voided.sale.id, reason: LONG_REASON });
  await api(page, 'credit.pay', {
    id: uuid(),
    customerId: customers[0].id,
    payments: [{ method: 'cash', amountCents: 100 }],
    cashReceivedCents: null,
  });
  await api(page, 'cash.withdraw', { id: uuid(), amountCents: BIG_CENTS - 100, reason: LONG_REASON });
  for (let i = 1; i <= 29; i += 1) await api(page, 'cash.withdraw', { id: uuid(), amountCents: SMALL_CENTS, reason: LONG_REASON });
  await api(page, 'saleUnits.create', {
    itemId: products[0].id,
    name: 'Saco de cuarenta libras con su medidor',
    factorMilli: 40_000,
    priceCents: BIG_CENTS,
  });
}

// Registros de los que se abre el detalle: el primer producto, el primer cliente, la primera venta (de contado, sin anular) y la caja.
export function readIds(dataDir) {
  const first = (sql) => readDb(dataDir, sql)[0].id;
  return {
    productId: first("SELECT id FROM items WHERE kind = 'product' ORDER BY id LIMIT 1"),
    customerId: first('SELECT id FROM customers ORDER BY id LIMIT 1'),
    saleId: first('SELECT id FROM sales WHERE number = 1'),
    cashId: first('SELECT id FROM cash_sessions LIMIT 1'),
  };
}

// Usuarios con nombre de 80 caracteres y usuario de 40, para que la lista de usuarios llegue a 50 filas.
// Solo el administrador crea usuarios.
export async function seedUsers(page) {
  for (let i = 1; i <= 50; i += 1) {
    const n = String(i).padStart(2, '0');
    await api(page, 'users.create', {
      fullName: fit(`José Antonio de la Santísima Trinidad Rodríguez Maldonado Castro ${n}`, 80),
      username: `jose.antonio.rodriguez.maldonado.cast${n}`.slice(0, 40),
      role: i % 2 ? 'cajero' : 'administrador',
      password: 'clave-larga-1',
    });
  }
}

const REPORT_KEYS = [
  'cierre-de-caja',
  'ventas',
  'ganancia',
  'cuentas-por-cobrar',
  'descuentos-y-devoluciones',
  'salidas-de-caja',
  'inventario',
  'por-vencer',
  'por-acabarse',
  'mas-vendidos',
  'perdidas-y-ajustes',
];

// Pantallas que ve cada puesto, con su título. list: la pantalla tiene paginación y se revisa también con 50 filas.
export function screensFor(role, ids) {
  const all = [
    { hash: '#/inicio', title: 'Inicio' },
    { hash: '#/vender', title: 'Vender', roles: ['cajero', 'administrador'] },
    { hash: '#/caja', title: 'Caja', list: true },
    { hash: `#/caja/${ids.cashId}`, title: null },
    { hash: '#/ventas', title: 'Ventas registradas', list: true },
    { hash: `#/ventas/${ids.saleId}`, title: null },
    { hash: '#/clientes', title: 'Clientes con crédito', list: true },
    { hash: `#/clientes/${ids.customerId}`, title: null, list: true },
    { hash: '#/reportes', title: 'Reportes' },
    ...REPORT_KEYS.map((key) => ({ hash: `#/reportes/${key}`, title: null, list: true })),
    { hash: '#/inventario', title: 'Inventario', list: true },
    { hash: `#/inventario/${ids.productId}`, title: null, list: true },
    { hash: '#/entrada', title: 'Entrada de mercadería', roles: ['cajero', 'administrador'] },
    { hash: '#/productos', title: 'Productos', list: true },
    { hash: `#/productos/${ids.productId}`, title: null },
    { hash: '#/servicios', title: 'Servicios', list: true },
    { hash: '#/categorias-y-unidades', title: 'Categorías y unidades' },
    { hash: '#/usuarios', title: 'Usuarios', roles: ['administrador', 'superadmin'], list: true },
    { hash: '#/auditoria', title: 'Auditoría', roles: ['administrador', 'superadmin'], list: true },
    { hash: '#/impresora', title: 'Impresora' },
    { hash: '#/respaldo-externo', title: 'Respaldo externo', roles: ['superadmin'] },
    { hash: '#/configuracion', title: 'Configuración de la sucursal', roles: ['administrador', 'superadmin'] },
    { hash: '#/ayuda', title: 'Ayuda' },
    { hash: '#/ayuda/vender', title: null },
  ];
  return all.filter((s) => !s.roles || s.roles.includes(role));
}

// Nombre de la pantalla para los hallazgos, sin el id del registro, que cambia en cada corrida.
export const screenLabel = (screen, role) => `${screen.hash.replace(/\/[0-9a-f-]{36}$|\/\d+$/, '/:id')} (${role.role})`;

export const ROLES = [
  { role: 'cajero', user: 'cajero', menu: 'Cajero' },
  { role: 'administrador', user: 'administrador', menu: 'Administrador' },
  { role: 'superadmin', user: 'moises', menu: 'Moises' },
];

const LOADED = () => !document.querySelector('main .spinner, .modal .spinner, [aria-busy="true"]');

// Abre la pantalla y espera a que termine de cargar: título, sin "Cargando" y sin pedidos pendientes que se vean.
export async function openScreen(page, screen) {
  await goTo(page, screen.hash);
  if (screen.title) await waitForScreen(page, screen.hash, screen.title);
  else await page.waitForFunction((h) => location.hash === h && document.querySelector('main h1'), screen.hash, { timeout: 5000 });
  await page.waitForFunction(LOADED, null, { timeout: 10000 });
}

// Cambia de puesto: cierra la sesión de quien está y entra el siguiente.
export async function switchRole(page, from, to) {
  if (from) await signOut(page, from.menu);
  await signIn(page, to.user);
}

// Cambia los registros por página de la primera lista de la pantalla con el control propio de la paginación.
export async function pageSize(page, size) {
  const control = page.locator('main').getByRole('combobox', { name: 'Registros por página' }).first();
  if (!(await control.count())) return false;
  await control.click();
  await page.getByRole('option', { name: String(size), exact: true }).click();
  await page.waitForFunction(LOADED, null, { timeout: 10000 });
  return true;
}

// Deja en la venta tres productos de nombre largo y un servicio, uno de L 999,999,999.99, si todavía no los tiene.
export async function fillSale(page) {
  if (await page.locator('main tbody tr').count()) return;
  for (const code of ['ALIMENTO-PREMIUM-001', 'ALIMENTO-PREMIUM-003', 'ALIMENTO-PREMIUM-004', 'SERVICIO-ESPECIA-002']) {
    await page.keyboard.press('F2');
    await page.keyboard.type(code);
    await page.keyboard.press('Enter');
  }
  await page.locator('main tbody tr').nth(3).waitFor();
}

// withErrors: la ventana crea algo y, guardada vacía, muestra los avisos de sus campos.
const byButton = (name, withErrors = false) => ({
  name: String(name),
  withErrors,
  // El botón que la abre, si el puesto lo tiene y está activo.
  async button(page) {
    const button = page
      .locator('main')
      .getByRole('button', { name, exact: typeof name === 'string' })
      .first();
    if (!(await button.count()) || (await button.getAttribute('aria-disabled')) === 'true' || (await button.isDisabled())) return null;
    return button;
  },
  async open(page) {
    const button = await this.button(page);
    if (!button) return false;
    await button.click();
    await page
      .locator('.modal-backdrop .modal')
      .waitFor({ timeout: 5000 })
      .catch((error) => {
        throw new Error(`La ventana de ${name} no abrió en ${page.url()}: ${error.message}`);
      });
    await page.waitForFunction(LOADED);
    return true;
  },
  async close(page) {
    await page.locator('.modal-backdrop .modal-foot .btn').first().click();
    // Si quedó algo escrito, la ventana pide confirmar antes de cerrar (RD-17).
    const discard = page.locator('.modal-bar').getByRole('button', { name: 'Descartar cambios' });
    if (await discard.isVisible()) await discard.click();
    await page.locator('.modal-backdrop').waitFor({ state: 'detached' });
  },
});

// Ventanas principales que se abren desde cada pantalla, por el nombre de su botón. Si el puesto no tiene el botón,
// open devuelve false y no se revisa.
export function screenModals(hash) {
  const names = {
    '#/vender': ['Cobrar (F8)', 'Descuento al total (F6)'],
    '#/caja': ['Registrar salida', /^Cerrar la caja/],
    '#/clientes': ['Nuevo cliente'],
    '#/productos': ['Nuevo producto'],
    '#/servicios': ['Nuevo servicio'],
    '#/usuarios': ['Nuevo usuario'],
    '#/configuracion': ['Cambiar la configuración'],
    '#/impresora': ['Cambiar impresora'],
    '#/respaldo-externo': ['Cambiar el límite'],
    '#/entrada': ['Producto nuevo'],
  };
  const detail = [
    [/^#\/clientes\/\d+$/, ['Recibir abono', 'Cambiar datos']],
    [/^#\/productos\/\d+$/, ['Cambiar datos', 'Ajustar inventario', 'Agregar unidad de venta']],
    [/^#\/ventas\/[0-9a-f-]+$/, ['Registrar devolución', 'Anular venta']],
  ];
  const withErrors = ['Registrar salida', 'Nuevo cliente', 'Nuevo producto', 'Nuevo servicio', 'Nuevo usuario'];
  const list = names[hash] ?? detail.find(([pattern]) => pattern.test(hash))?.[1] ?? [];
  return list.map((name) => byButton(name, withErrors.includes(name)));
}

// Pone la ventana del tamaño del área de trabajo. Si el sistema no deja una ventana más grande que su pantalla (la del CI
// es chica), se achica la ventana y se aleja la página con el zoom en la misma proporción: quedan los mismos píxeles CSS.
export async function fitWindow(app, page, area) {
  const apply = (zoom) =>
    app.evaluate(
      ({ BrowserWindow }, { w, h, z }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.unmaximize();
        // El mínimo de la ventana puede ser más grande que el área de trabajo: lo que pasa de la pantalla no se ve, así
        // que se mide lo que sí se ve. Que el mínimo no quepa se revisa aparte.
        win.setMinimumSize(1, 1);
        win.setContentSize(Math.round(w * z), Math.round(h * z));
        win.webContents.setZoomFactor(z);
      },
      { w: area.width, h: area.height, z: zoom },
    );
  const reached = (expected) =>
    page
      .waitForFunction((e) => Math.abs(innerWidth - e.width) <= 2 && Math.abs(innerHeight - e.height) <= 2, expected, { timeout: 2000 })
      .then(() => true)
      .catch(() => false);
  await apply(1);
  if (await reached(area)) return;
  const got = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await apply(Math.min(got.width / area.width, got.height / area.height));
  assert.ok(await reached(area), `la ventana no llegó a ${area.width}x${area.height} px CSS`);
}
