// Fase 14: una escena por página del manual. Cada una deja la app en el estado que pide la captura de su página
// (el campo capture de src/renderer/js/help/pages.js) y dice qué parte de la ventana se guarda.
import crypto from 'node:crypto';
import { api, goTo, waitForScreen } from '../../test/e2e/helpers.js';
import { formatDate } from '../../src/renderer/js/shared/format.js';
import { monthOptions } from '../../src/renderer/js/shared/reports.js';
import { reportMonth } from './datos-demo.js';

// area: 'window' guarda la ventana entera; 'content' sin el menú de la izquierda, para que el texto se lea en la ayuda;
// 'dialog' solo la ventana abierta, con un margen; 'element:<selector>' solo ese elemento; 'ticket' es el ticket
// impreso, que arma capturas.js.
// user: quién entra. null deja la app en Iniciar sesión.
// hover: la escena deja el puntero donde lo puso; si no, capturas.js lo saca de la pantalla.

const open = async (page, hash, title) => {
  await goTo(page, hash);
  await waitForScreen(page, hash, title);
};

const settle = (page) =>
  page.waitForFunction(() => !document.querySelector('main [aria-busy="true"], main .state-loading'), null, { timeout: 10_000 });

async function choose(page, scope, label, option) {
  await scope.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option }).first().click();
}

async function addToSale(page, text, name) {
  await page.keyboard.press('F2');
  await page.keyboard.type(text);
  await page.locator('.search-option', { hasText: name }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: `Cantidad de ${name}` }).waitFor();
}

// Venta con un producto, un saco y un servicio.
async function fillSale(page) {
  await open(page, '#/vender', 'Vender');
  await addToSale(page, 'MED-001', 'Meloxicam 15 mg');
  await page.keyboard.press('F4');
  await page.keyboard.type('10');
  await addToSale(page, 'ALI-002', 'Concentrado para ganado lechero');
  await choose(page, page.locator('main'), 'Unidad de Concentrado para ganado lechero', /Saco de 100 libras/);
  await addToSale(page, 'SER-001', 'Consulta veterinaria');
}

async function openCheckout(page) {
  await page.keyboard.press('F8');
  const checkout = page.getByRole('dialog', { name: 'Cobrar' });
  await checkout.waitFor();
  return checkout;
}

async function report(page, key, title, mode) {
  await open(page, `#/reportes/${key}`, title);
  if (mode) {
    await page.getByRole('radio', { name: mode }).click();
  }
  // Por mes muestra el mes de hace 15 días: a principio de mes, el actual casi no tiene datos.
  const month = reportMonth();
  if (mode === 'Por mes' && month !== formatDate(new Date()).slice(0, 7)) {
    const { label } = monthOptions(formatDate(new Date())).find((m) => m.value === month);
    await choose(page, page.locator('main'), 'Mes', label);
  }
  await settle(page);
  await page.locator('.report-results table').first().waitFor();
}

export const SCENES = [
  {
    key: 'recorridos-guiados',
    user: 'cajero',
    area: 'window',
    async run({ page }) {
      await open(page, '#/ayuda/guia-hacer-una-venta', 'Guía: Hacer una venta');
      await page.getByRole('button', { name: 'Empezar el recorrido guiado' }).click();
      await page.locator('.tour').getByRole('button', { name: 'Siguiente' }).click();
      await waitForScreen(page, '#/vender', 'Vender');
      await page.locator('.tour').waitFor();
      await page.locator('.tour-ring').waitFor();
    },
  },
  {
    key: 'inicio',
    area: 'window',
    async run({ page }) {
      await open(page, '#/inicio', 'Inicio');
      await page.locator('.alert-item').first().waitFor();
      await settle(page);
    },
  },
  // Muestra la ayuda de Inicio con su captura: va después de la escena inicio.
  {
    key: 'ayuda',
    area: 'window',
    hover: true,
    async run({ page }) {
      await page.getByRole('button', { name: 'Ayuda' }).click();
      await waitForScreen(page, '#/ayuda/inicio', 'Ayuda: Inicio');
      await page.getByRole('button', { name: 'Ayuda' }).hover();
    },
  },
  {
    key: 'vender',
    user: 'cajero',
    async run({ page }) {
      await fillSale(page);
    },
  },
  {
    key: 'cobrar-y-pago-mixto',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await fillSale(page);
      const checkout = await openCheckout(page);
      await page.keyboard.press('Alt+2');
      await page.keyboard.type('1000');
      await page.keyboard.press('Alt+1');
      await page.keyboard.press('Tab');
      await page.keyboard.type('500');
      await checkout.locator('.sale-change').waitFor();
    },
  },
  {
    key: 'descuentos',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await fillSale(page);
      await page.keyboard.press('F6');
      const discount = page.getByRole('dialog', { name: 'Descuento al total' });
      await discount.getByLabel('Porcentaje').fill('10');
    },
  },
  {
    key: 'atajos-de-teclado',
    user: 'cajero',
    area: 'element:.sale-keys',
    async run({ page }) {
      await fillSale(page);
    },
  },
  {
    key: 'ventas-del-dia',
    async run({ page }) {
      await open(page, '#/ventas', 'Ventas registradas');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'ticket-de-venta',
    area: 'ticket',
  },
  {
    key: 'reimprimir-un-ticket',
    async run({ page, mixedSale }) {
      await open(page, `#/ventas/${mixedSale.id}`, `Venta ${mixedSale.code}`);
      await page.getByRole('button', { name: 'Reimprimir ticket' }).waitFor();
    },
  },
  {
    key: 'configurar-la-impresora',
    printer: true,
    async run({ page }) {
      await open(page, '#/impresora', 'Impresora');
      await page.locator('.ticket-preview').waitFor();
    },
  },
  {
    key: 'anular-una-venta',
    area: 'dialog',
    async run({ page, mixedSale }) {
      await open(page, `#/ventas/${mixedSale.id}`, `Venta ${mixedSale.code}`);
      await page.getByRole('button', { name: 'Anular venta' }).click();
      const form = page.getByRole('dialog', { name: `Anular la venta ${mixedSale.code}` });
      await form.getByLabel('Motivo de la anulación').fill('La transferencia no llegó a la cuenta');
    },
  },
  {
    key: 'devoluciones',
    area: 'dialog',
    async run({ page, mixedSale }) {
      await open(page, `#/ventas/${mixedSale.id}`, `Venta ${mixedSale.code}`);
      await page.getByRole('button', { name: 'Registrar devolución' }).click();
      const form = page.getByRole('dialog', { name: `Devolución de la venta ${mixedSale.code}` });
      await form.getByRole('textbox', { name: 'Cantidad a devolver de Meloxicam 15 mg' }).fill('5');
      await form.getByLabel('Motivo de la devolución').fill('El perro no las necesitó');
    },
  },
  {
    key: 'clientes-con-credito',
    async run({ page }) {
      await open(page, '#/clientes', 'Clientes con crédito');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'vender-a-credito',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await fillSale(page);
      const checkout = await openCheckout(page);
      await page.keyboard.press('Alt+4');
      await page.keyboard.type('roble');
      await checkout.locator('.search-option', { hasText: 'Finca El Roble' }).waitFor();
      await page.keyboard.press('Enter');
      await checkout.locator('.facts', { hasText: 'Finca El Roble' }).waitFor();
      await page.keyboard.press('Alt+1');
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('500');
    },
  },
  {
    key: 'recibir-un-abono',
    area: 'dialog',
    async run({ page, ids }) {
      const customer = ids.customers['Finca El Roble'];
      await open(page, `#/clientes/${customer}`, 'Finca El Roble');
      await page.getByRole('button', { name: 'Recibir abono' }).click();
      const payment = page.getByRole('dialog', { name: 'Abono de Finca El Roble' });
      await payment.waitFor();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('1000');
    },
  },
  {
    key: 'caja',
    tall: true,
    user: 'cajero',
    async run({ page }) {
      await open(page, '#/caja', 'Caja');
      await page.getByRole('heading', { name: 'Cuadre del efectivo' }).waitFor();
    },
  },
  {
    key: 'abrir-caja',
    user: 'cajero',
    todayCash: false,
    area: 'dialog',
    async run({ page }) {
      await open(page, '#/caja', 'Caja');
      await page.locator('main').getByRole('button', { name: 'Abrir caja' }).click();
      await page.getByRole('dialog', { name: 'Abrir caja' }).waitFor();
    },
  },
  {
    key: 'salidas-para-gastos',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await open(page, '#/caja', 'Caja');
      await page.getByRole('button', { name: 'Registrar salida' }).click();
      const form = page.getByRole('dialog', { name: 'Registrar salida para gastos' });
      await form.getByLabel('Monto (L)').fill('85');
      await form.getByLabel('Motivo').fill('Compra de bolsas para despacho');
    },
  },
  {
    key: 'cerrar-caja',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await open(page, '#/caja', 'Caja');
      await page.getByRole('button', { name: /^Cerrar la caja del/ }).click();
      const form = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
      await form.getByLabel('Efectivo contado en la gaveta (L)').fill(await countedShort(page));
      await form.getByLabel('Nota (opcional)').fill('Faltó cambio para un billete de 500');
      await form.locator('.cash-difference').waitFor();
    },
  },
  {
    key: 'reabrir-un-cierre',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      const status = await api(page, 'cash.status', {});
      await api(page, 'cash.close', { id: crypto.randomUUID(), countedCashCents: status.session.summary.expectedCashCents });
      await open(page, '#/caja', 'Caja');
      await page.getByRole('button', { name: 'Reabrir la caja' }).click();
      const form = page.getByRole('dialog', { name: /^Reabrir la caja del/ });
      await form.getByLabel('Motivo de la reapertura').fill('Faltó registrar una salida para gastos');
    },
  },
  {
    key: 'reportes',
    async run({ page }) {
      await open(page, '#/reportes', 'Reportes');
    },
  },
  {
    key: 'reportes-descargar',
    async run({ page }) {
      await report(page, 'ventas', 'Ventas');
    },
  },
  { key: 'reporte-cierre-de-caja', tall: true, run: ({ page }) => report(page, 'cierre-de-caja', 'Cierre de caja', 'Por mes') },
  { key: 'reporte-ventas', tall: true, run: ({ page }) => report(page, 'ventas', 'Ventas') },
  { key: 'reporte-ganancia', tall: true, run: ({ page }) => report(page, 'ganancia', 'Ganancia', 'Por mes') },
  { key: 'reporte-cuentas-por-cobrar', tall: true, run: ({ page }) => report(page, 'cuentas-por-cobrar', 'Cuentas por cobrar', 'Por mes') },
  {
    key: 'reporte-descuentos-y-devoluciones',
    tall: true,
    run: ({ page }) => report(page, 'descuentos-y-devoluciones', 'Descuentos y devoluciones', 'Por mes'),
  },
  { key: 'reporte-salidas-de-caja', tall: true, run: ({ page }) => report(page, 'salidas-de-caja', 'Salidas de caja', 'Por mes') },
  { key: 'reporte-inventario', tall: true, run: ({ page }) => report(page, 'inventario', 'Inventario') },
  { key: 'reporte-por-vencer', tall: true, run: ({ page }) => report(page, 'por-vencer', 'Por vencer y vencidos') },
  { key: 'reporte-por-acabarse', tall: true, run: ({ page }) => report(page, 'por-acabarse', 'Por acabarse') },
  { key: 'reporte-mas-vendidos', tall: true, run: ({ page }) => report(page, 'mas-vendidos', 'Más vendidos y sin movimiento', 'Por mes') },
  { key: 'reporte-perdidas-y-ajustes', tall: true, run: ({ page }) => report(page, 'perdidas-y-ajustes', 'Pérdidas y ajustes', 'Por mes') },
  {
    key: 'inventario',
    async run({ page }) {
      await open(page, '#/inventario', 'Inventario');
      // Con el filtro en Con alguna alerta, las filas que quedan debajo del menú abierto muestran su alerta.
      await choose(page, page.locator('main'), 'Alerta', /Con alguna alerta/);
      await page.locator('main tbody tr').first().waitFor();
      await page.getByRole('combobox', { name: 'Alerta' }).click();
      await page.getByRole('option').first().waitFor();
    },
  },
  {
    key: 'que-significa-cada-alerta',
    async run({ page }) {
      await open(page, '#/inventario', 'Inventario');
      await choose(page, page.locator('main'), 'Alerta', /Con alguna alerta/);
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'registrar-mercaderia',
    tall: true,
    async run({ page }) {
      await open(page, '#/entrada', 'Entrada de mercadería');
      const lines = page.locator('form section.panel');
      await pickProduct(page, lines.nth(0), 'MED-002', 'Amoxicilina 500 mg');
      await lines.nth(0).getByLabel('Cantidad').fill('100');
      await lines.nth(0).getByLabel('Costo por unidad (L)').fill('6');
      await lines.nth(0).getByLabel('Vencimiento', { exact: true }).fill(inDays(400));
      await page.getByRole('button', { name: 'Agregar otro producto' }).click();
      await pickProduct(page, lines.nth(1), 'ALI-003', 'Alimento para pollo de engorde');
      await choose(page, lines.nth(1), 'Unidad', /Saco de 100 libras/);
      await lines.nth(1).getByLabel('Cantidad').fill('5');
      await lines.nth(1).getByLabel('Costo por unidad (L)').fill('900');
      await page.locator('.entry-total').waitFor();
    },
  },
  {
    key: 'ajustar-inventario',
    area: 'dialog',
    async run({ page, ids }) {
      await adjustForm(page, ids);
    },
  },
  {
    key: 'historial-de-un-producto',
    tall: true,
    async run({ page, ids }) {
      await open(page, `#/inventario/${ids.products['MED-001']}`, 'Meloxicam 15 mg');
      await page.getByRole('heading', { name: 'Historial' }).waitFor();
      await settle(page);
    },
  },
  {
    key: 'productos',
    async run({ page }) {
      await open(page, '#/productos', 'Productos');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'servicios',
    async run({ page }) {
      await open(page, '#/servicios', 'Servicios');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'unidades-y-fracciones',
    tall: true,
    async run({ page, ids }) {
      await open(page, `#/productos/${ids.products['ALI-002']}`, 'Concentrado para ganado lechero');
      await settle(page);
    },
  },
  {
    key: 'categorias-y-unidades',
    tall: true,
    async run({ page }) {
      await open(page, '#/categorias-y-unidades', 'Categorías y unidades');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'usuarios',
    async run({ page }) {
      await open(page, '#/usuarios', 'Usuarios');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'auditoria',
    tall: true,
    async run({ page }) {
      await open(page, '#/auditoria', 'Auditoría');
      await page.locator('main tbody tr').first().waitFor();
    },
  },
  {
    key: 'configuracion',
    tall: true,
    async run({ page }) {
      await open(page, '#/configuracion', 'Configuración de la sucursal');
      await settle(page);
    },
  },
  {
    key: 'iniciar-sesion',
    user: null,
    area: 'window',
    async run({ page }) {
      await page.getByLabel('Usuario', { exact: true }).fill('cajero');
    },
  },
  {
    key: 'guia-hacer-una-venta',
    user: 'cajero',
    area: 'window',
    async run({ page }) {
      await fillSale(page);
      await openCheckout(page);
    },
  },
  {
    key: 'guia-registrar-una-devolucion',
    area: 'window',
    async run(ctx) {
      await SCENES.find((s) => s.key === 'devoluciones').run(ctx);
    },
  },
  {
    key: 'guia-vender-a-credito',
    user: 'cajero',
    area: 'dialog',
    async run({ page }) {
      await fillSale(page);
      const checkout = await openCheckout(page);
      await page.keyboard.press('Alt+4');
      await page.keyboard.type('encino');
      await checkout.locator('.search-option', { hasText: 'Lechería El Encino' }).waitFor();
      await page.keyboard.press('Enter');
      await checkout.getByText('Vender a crédito aunque pase el límite').waitFor();
    },
  },
  {
    key: 'guia-recibir-un-abono',
    tall: true,
    async run({ page, ids }) {
      const customer = ids.customers['Finca El Roble'];
      await open(page, `#/clientes/${customer}`, 'Finca El Roble');
      await page.getByRole('button', { name: 'Recibir abono' }).click();
      const payment = page.getByRole('dialog', { name: 'Abono de Finca El Roble' });
      await payment.waitFor();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('1500');
      await payment.getByRole('button', { name: 'Registrar abono' }).click();
      await page.locator('.toast', { hasText: 'registrado.' }).waitFor();
      await payment.waitFor({ state: 'detached' });
    },
  },
  {
    key: 'guia-cerrar-la-caja',
    tall: true,
    user: 'cajero',
    async run({ page }) {
      await open(page, '#/caja', 'Caja');
      await page.getByRole('button', { name: /^Cerrar la caja del/ }).click();
      const form = page.getByRole('dialog', { name: /^Cerrar la caja del/ });
      await form.getByLabel('Efectivo contado en la gaveta (L)').fill(await countedShort(page));
      await form.getByLabel('Nota (opcional)').fill('Faltó cambio para un billete de 500');
      await form.getByRole('button', { name: 'Cerrar caja' }).click();
      await page.locator('.page-head').getByText('Cerrada').waitFor();
      await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 15_000 });
    },
  },
  {
    key: 'guia-registrar-mercaderia',
    async run({ page }) {
      await open(page, '#/entrada', 'Entrada de mercadería');
      await page.getByRole('button', { name: 'Producto nuevo' }).click();
      const form = page.getByRole('dialog', { name: 'Nuevo producto' });
      await form.getByLabel('Código').fill('MED-006');
      await form.getByLabel('Nombre', { exact: true }).fill('Vitaminas AD3E inyectable 100 ml');
      await choose(page, form, 'Categoría', 'Medicinas');
      await choose(page, form, 'Unidad', 'frasco');
      await form.getByLabel('Costo por unidad (L)').fill('140');
      await form.getByLabel('Precio de venta por unidad (L)').fill('215');
      await form.getByRole('button', { name: 'Crear producto' }).click();
      await form.waitFor({ state: 'detached' });
      const line = page.locator('form section.panel').first();
      await line.getByLabel('Cantidad').fill('12');
      await line.getByLabel('Costo por unidad (L)').fill('140');
      await line.getByLabel('Vencimiento', { exact: true }).fill(inDays(540));
      await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 15_000 });
    },
  },
  {
    key: 'guia-ajuste-de-inventario',
    area: 'window',
    async run({ page, ids }) {
      await adjustForm(page, ids);
    },
  },
];

// Lo contado en la gaveta: L 20 menos que lo esperado.
async function countedShort(page) {
  const status = await api(page, 'cash.status', {});
  return ((status.session.summary.expectedCashCents - 2000) / 100).toFixed(2);
}

async function pickProduct(page, line, text, option) {
  await line.getByRole('combobox', { name: 'Producto', exact: true }).click();
  await page.getByRole('combobox', { name: 'Escribir para buscar' }).fill(text);
  await page.getByRole('option', { name: new RegExp(option) }).click();
  await line.getByRole('combobox', { name: 'Unidad', exact: true }).waitFor();
}

async function adjustForm(page, ids) {
  await open(page, `#/inventario/${ids.products['ANT-001']}`, 'Ivermectina 1 % 50 ml');
  await page.getByRole('button', { name: 'Ajustar inventario' }).click();
  const form = page.getByRole('dialog', { name: 'Ajustar inventario: Ivermectina 1 % 50 ml' });
  await choose(page, form, 'Motivo', 'Dañado');
  await form.getByLabel('Cantidad, en frascos').fill('2');
  await form.getByLabel(/^Nota/).fill('Se quebraron al bajarlos del estante');
}

const inDays = (days) => formatDate(new Date(Date.now() + days * 86_400_000));
