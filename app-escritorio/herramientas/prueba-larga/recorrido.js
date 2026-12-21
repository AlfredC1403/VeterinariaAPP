import crypto from 'node:crypto';
import { api, goTo, waitForScreen } from '../../test/e2e/helpers.js';
import { median } from './medicion.js';

const PRODUCTS = [
  { code: 'LAR-001', name: 'Meloxicam 15 mg' },
  { code: 'LAR-002', name: 'Desparasitante canino' },
  { code: 'LAR-003', name: 'Shampoo medicado' },
];

// Pantallas que se recorren de vez en cuando, con el título que muestran ya cargadas.
const SCREENS = [
  ['#/inicio', 'Inicio'],
  ['#/inventario', 'Inventario'],
  ['#/ventas', 'Ventas registradas'],
  ['#/reportes', 'Reportes'],
  ['#/reportes/ventas', 'Ventas'],
];

// Productos con existencia para meses de ventas, creados por el cajero como en la prueba de la Fase 5.
export async function prepareCatalog(page) {
  const category = await api(page, 'categories.create', { name: 'Prueba larga' });
  const unit = await api(page, 'units.create', { name: 'unidad' });
  for (const [i, { code, name }] of PRODUCTS.entries()) {
    const product = await api(page, 'products.create', {
      code,
      name,
      categoryId: category.id,
      unitId: unit.id,
      allowsFraction: false,
      tracksExpiry: false,
      costCents: 100 + i * 25,
      priceCents: 250 + i * 75,
    });
    await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: product.id, quantityMilli: 1e9, unitCostCents: 100 + i * 25 });
  }
}

// Si la prueba pasa la medianoche, cierra la caja de ayer con lo esperado y abre la de hoy, como lo haría el cajero.
async function ensureCashOpen(page) {
  let status = await api(page, 'cash.status', {});
  if (status.state === 'stale') {
    await api(page, 'cash.close', { id: crypto.randomUUID(), countedCashCents: status.session.summary.expectedCashCents });
    status = await api(page, 'cash.status', {});
  }
  if (status.state === 'none') await api(page, 'cash.open', { id: crypto.randomUUID(), openingFundCents: status.fixedFundCents ?? 0 });
}

async function openSell(page) {
  await goTo(page, '#/vender');
  await waitForScreen(page, '#/vender', 'Vender');
}

// Espera con funciones de la página y no con locators: Playwright retiene los elementos que encuentra un locator
// mientras dura la sesión, y cada ventana cerrada seguiría contando como memoria de la app.
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000, polling: 50 });

// Una venta solo con el teclado, en efectivo exacto. Devuelve los milisegundos desde F2 hasta la venta guardada.
async function sellOnce(page, { code, name }) {
  const started = performance.now();
  await page.keyboard.press('F2');
  await page.keyboard.type(code);
  await until(page, (n) => [...document.querySelectorAll('.search-option')].some((o) => o.textContent.includes(n)), name);
  await page.keyboard.press('Enter');
  await until(page, (n) => Boolean(document.querySelector(`[aria-label="Cantidad de ${n}"]`)), name);
  await page.keyboard.press('F8');
  // Un Enter antes de que Cobrar tome el foco se pierde.
  await until(page, () => document.activeElement?.closest('[role="dialog"]')?.querySelector('h2')?.textContent === 'Cobrar');
  await page.keyboard.press('Enter');
  await until(page, () => /^Venta .+ guardada$/.test(document.querySelector('[role="dialog"] h2')?.textContent ?? ''));
  const elapsed = performance.now() - started;
  // La ventana de la venta guardada no hace caso al Enter en los primeros instantes.
  for (let tries = 0; tries < 50 && (await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')))); tries += 1) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
  }
  await until(
    page,
    () => !document.querySelector('[role="dialog"]') && document.querySelector('main').textContent.includes('La venta está vacía.'),
  );
  return elapsed;
}

// Recorre las pantallas hasta que cada una termina de cargar y vuelve a Vender. Devuelve los milisegundos del recorrido.
async function visitScreens(page) {
  const started = performance.now();
  for (const [hash, title] of SCREENS) {
    await goTo(page, hash);
    await waitForScreen(page, hash, title);
    await page.waitForFunction(() => !document.querySelector('main .state[role="status"]'), null, { timeout: 30000 });
  }
  await openSell(page);
  return performance.now() - started;
}

// Después de una falla cierra las ventanas y vuelve a Vender. Una línea que quedó se cobra con la venta siguiente.
async function recover(page) {
  for (let i = 0; i < 5 && (await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')))); i += 1) {
    await page.keyboard.press('Escape');
  }
  await openSell(page);
}

const MB = 1024 * 1024;

// Mide después de forzar la recolección de basura en la ventana y en el proceso principal, para ver solo lo que queda vivo.
async function takeSample(app, cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  const main = await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    process.getBuiltinModule('v8').setFlagsFromString('--expose-gc');
    process.getBuiltinModule('vm').runInNewContext('gc')();
    const rendererPid = BrowserWindow.getAllWindows()[0]?.webContents.getOSProcessId();
    const metrics = electronApp.getAppMetrics();
    return {
      memory: process.memoryUsage(),
      resources: process.getActiveResourcesInfo().length,
      // workingSetSize viene en KB.
      totalKb: metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0),
      rendererKb: metrics.find((m) => m.pid === rendererPid)?.memory.workingSetSize ?? 0,
    };
  });
  return {
    rendererHeapMb: heap.usedSize / MB,
    rendererWorkingSetMb: main.rendererKb / 1024,
    mainHeapMb: main.memory.heapUsed / MB,
    mainRssMb: main.memory.rss / MB,
    totalWorkingSetMb: main.totalKb / 1024,
    domNodes: dom.nodes,
    jsListeners: dom.jsEventListeners,
    documents: dom.documents,
    mainResources: main.resources,
  };
}

// Vende cada saleEveryMs hasta durationMs, recorre las pantallas cada visitEverySales ventas y toma una muestra cada
// sampleEveryMs, siempre en Vender con la venta vacía para que los nodos se comparen entre sí. Con cinco ventas
// seguidas que fallan se detiene y lo dice en aborted.
export async function soak({
  app,
  page,
  durationMs,
  saleEveryMs,
  sampleEveryMs,
  visitEverySales,
  onSample = () => {},
  onError = () => {},
}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  const samples = [];
  const saleTimes = [];
  let failedSales = 0;
  let consecutiveFailures = 0;
  let visitMs = null;
  let aborted = null;
  let pendingTimes = [];
  const started = Date.now();
  let nextSample = started;
  await openSell(page);
  while (Date.now() - started < durationMs) {
    const saleStarted = Date.now();
    try {
      await ensureCashOpen(page);
      const time = await sellOnce(page, PRODUCTS[saleTimes.length % PRODUCTS.length]);
      saleTimes.push(time);
      pendingTimes.push(time);
      consecutiveFailures = 0;
      if (saleTimes.length % visitEverySales === 0) visitMs = await visitScreens(page);
    } catch (error) {
      failedSales += 1;
      consecutiveFailures += 1;
      onError(error);
      if (consecutiveFailures >= 5) {
        aborted = `Cinco ventas seguidas fallaron. La última: ${error.message.split('\n')[0]}`;
        break;
      }
      await recover(page).catch(() => {});
    }
    if (Date.now() >= nextSample) {
      const sample = {
        minute: samples.length,
        elapsedHours: (Date.now() - started) / 3600000,
        sales: saleTimes.length,
        ...(await takeSample(app, cdp)),
        medianSaleMs: pendingTimes.length ? median(pendingTimes) : null,
        visitMs,
      };
      samples.push(sample);
      onSample(sample, samples);
      pendingTimes = [];
      nextSample = Date.now() + sampleEveryMs;
    }
    const wait = saleEveryMs - (Date.now() - saleStarted);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return { samples, saleTimes, failedSales, aborted };
}
