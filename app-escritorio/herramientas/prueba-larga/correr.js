// Prueba de larga duración de la Fase 13: la app abierta horas con ventas por teclado cada pocos segundos.
// Linux sin pantalla: xvfb-run -a node herramientas/prueba-larga/correr.js --horas 12
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp } from '../../test/e2e/helpers.js';
import { parseOptions, summaryText, toCsv, verdict } from './medicion.js';
import { prepareCatalog, soak } from './recorrido.js';

const SAMPLE_EVERY_MS = 60000;
const VISIT_EVERY_SALES = 20;

let options;
try {
  options = parseOptions(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const csvPath = path.resolve(options.outputDir, `prueba-larga-${stamp}.csv`);
const summaryPath = path.resolve(options.outputDir, `prueba-larga-${stamp}.txt`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-larga-'));
const dataDir = path.join(root, 'datos');
fs.mkdirSync(dataDir);
fs.mkdirSync(options.outputDir, { recursive: true });

let app;
let exitCode = 2;
const startedAt = new Date();
const cleanUp = async () => {
  await app?.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};
process.once('SIGINT', async () => {
  console.error('Prueba detenida antes de terminar.');
  await cleanUp();
  process.exit(2);
});
try {
  const launched = await launchApp(dataDir, { executablePath: options.executablePath, user: 'cajero' });
  app = launched.app;
  await prepareCatalog(launched.page);
  console.log(`Prueba de ${options.hours} h, una venta cada ${options.saleSeconds} s. Muestras en ${csvPath}`);
  const run = await soak({
    app,
    page: launched.page,
    durationMs: options.hours * 3600000,
    saleEveryMs: options.saleSeconds * 1000,
    sampleEveryMs: SAMPLE_EVERY_MS,
    visitEverySales: VISIT_EVERY_SALES,
    // El CSV se reescribe en cada muestra para poder revisarlo mientras corre.
    onSample: (sample, samples) => {
      fs.writeFileSync(csvPath, toCsv(samples));
      console.log(
        `${sample.minute} min: ${sample.sales} ventas, ventana ${sample.rendererHeapMb.toFixed(1)} MB, principal ${sample.mainHeapMb.toFixed(1)} MB, ${sample.domNodes} nodos, venta ${Math.round(sample.medianSaleMs ?? 0)} ms`,
      );
    },
    onError: (error) => console.error(`Una venta falló: ${error.message.split('\n')[0]}`),
  });
  if (run.aborted) {
    console.error(run.aborted);
  } else {
    const result = verdict(run.samples, run.saleTimes, run.failedSales);
    const text = summaryText({ samples: run.samples, saleTimes: run.saleTimes, result, startedAt, endedAt: new Date() });
    fs.writeFileSync(summaryPath, text);
    console.log(`\n${text}\nResumen en ${summaryPath}`);
    exitCode = result.passed ? 0 : 1;
  }
} catch (error) {
  console.error(`No se pudo correr la prueba: ${error.message.split('\n')[0]}`);
} finally {
  await cleanUp();
}
process.exit(exitCode);
