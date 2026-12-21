import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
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
    // En Windows el working set sube y baja cuando el sistema recorta páginas; privateBytes sigue lo que la app reserva.
    const kb = (m) => (process.platform === 'win32' ? m.memory.privateBytes : m.memory.workingSetSize);
    return {
      memory: process.memoryUsage(),
      resources: process.getActiveResourcesInfo().length,
      totalKb: metrics.reduce((sum, m) => sum + kb(m), 0),
      rendererKb: metrics.find((m) => m.pid === rendererPid)?.memory.workingSetSize ?? 0,
    };
  });
  return {
    rendererHeapMb: heap.usedSize / MB,
    rendererWorkingSetMb: main.rendererKb / 1024,
    mainHeapMb: main.memory.heapUsed / MB,
    mainRssMb: main.memory.rss / MB,
    totalMemoryMb: main.totalKb / 1024,
    domNodes: dom.nodes,
    jsListeners: dom.jsEventListeners,
    documents: dom.documents,
    mainResources: main.resources,
  };
}

// Con Ctrl+C la app también recibe la señal y la venta falla antes de que llegue el aviso a este proceso.
async function stopRequested(signal) {
  if (!signal) return false;
  await sleep(200);
  return signal.aborted;
}

// Vende cada saleEveryMs hasta durationMs o hasta que se aborta signal, y recorre las pantallas cada visitEverySales ventas.
// Mide solo después de una venta cobrada, con Vender vacía. Con cinco fallas seguidas se detiene y lo dice en aborted.
export async function soak({
  app,
  page,
  durationMs,
  saleEveryMs,
  sampleEveryMs,
  visitEverySales,
  signal,
  onSample = () => {},
  onError = () => {},
}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  const run = { samples: [], saleTimes: [], visitTimes: [], failures: [], aborted: null };
  let consecutiveFailures = 0;
  let pendingTimes = [];
  const started = Date.now();
  let nextSample = started;
  await openSell(page);
  while (Date.now() - started < durationMs && !signal?.aborted) {
    const saleStarted = Date.now();
    let sold = false;
    try {
      await ensureCashOpen(page);
      const time = await sellOnce(page, PRODUCTS[run.saleTimes.length % PRODUCTS.length]);
      run.saleTimes.push(time);
      pendingTimes.push(time);
      consecutiveFailures = 0;
      sold = true;
      if (run.saleTimes.length % visitEverySales === 0) run.visitTimes.push(await visitScreens(page));
    } catch (error) {
      if (await stopRequested(signal)) break;
      const message = error.message.split('\n')[0];
      run.failures.push({ at: new Date(), message });
      consecutiveFailures += 1;
      onError(error);
      if (consecutiveFailures >= 5) {
        run.aborted = `Cinco ventas seguidas fallaron. La última: ${message}`;
        break;
      }
      await recover(page).catch(() => {});
    }
    if (sold && Date.now() >= nextSample) {
      const sample = {
        minute: run.samples.length,
        elapsedHours: (Date.now() - started) / 3600000,
        sales: run.saleTimes.length,
        ...(await takeSample(app, cdp)),
        medianSaleMs: pendingTimes.length ? median(pendingTimes) : null,
        visitMs: run.visitTimes.at(-1) ?? null,
      };
      run.samples.push(sample);
      onSample(sample, run.samples);
      pendingTimes = [];
      nextSample = Date.now() + sampleEveryMs;
    }
    const wait = saleEveryMs - (Date.now() - saleStarted);
    if (wait > 0) await sleep(wait, undefined, { signal }).catch(() => {});
  }
  return run;
}
