// Prueba de larga duración de la Fase 13: la app abierta horas con ventas por teclado cada pocos segundos.
// Linux sin pantalla: xvfb-run -a node herramientas/prueba-larga/correr.js --horas 12
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, makeTempRoot } from '../../test/e2e/helpers.js';
import { outputBaseName, parseOptions, summaryText, toCsv, verdict } from './medicion.js';
import { prepareCatalog, soak } from './recorrido.js';

const SAMPLE_EVERY_MS = 60000;
const VISIT_EVERY_SALES = 20;
const firstLine = (error) => String(error?.message ?? error).split('\n')[0];

let options;
try {
  options = parseOptions(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const outputDir = path.resolve(options.outputDir);
try {
  fs.mkdirSync(outputDir, { recursive: true });
} catch (error) {
  console.error(`No se pudo crear la carpeta de resultados ${outputDir}: ${firstLine(error)}`);
  process.exit(2);
}
const startedAt = new Date();
const baseName = outputBaseName(startedAt, (name) => ['.csv', '.txt'].some((ext) => fs.existsSync(path.join(outputDir, name + ext))));
const csvPath = path.join(outputDir, `${baseName}.csv`);
const summaryPath = path.join(outputDir, `${baseName}.txt`);
const temp = makeTempRoot('vetcastro-larga-');

let app;
let exitCode = 2;
const stop = new AbortController();
const cleanUp = async () => {
  await app?.close().catch(() => {});
  temp.remove();
};
// La primera señal termina la venta en curso y guarda el resumen parcial; la segunda sale sin esperar.
const onSignal = async () => {
  if (!stop.signal.aborted) {
    console.error('Deteniendo la prueba. Se guarda lo medido hasta ahora.');
    stop.abort();
    return;
  }
  await cleanUp();
  process.exit(2);
};
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(name, onSignal);

try {
  const launched = await launchApp(temp.dataDir, { executablePath: options.executablePath, user: 'cajero' });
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
    signal: stop.signal,
    // El CSV se reescribe en cada muestra para poder revisarlo mientras corre.
    onSample: (sample, samples) => {
      fs.writeFileSync(csvPath, toCsv(samples));
      console.log(
        `${sample.minute} min: ${sample.sales} ventas, ventana ${sample.rendererHeapMb.toFixed(1)} MB, principal ${sample.mainHeapMb.toFixed(1)} MB, ${sample.domNodes} nodos, venta ${Math.round(sample.medianSaleMs ?? 0)} ms`,
      );
    },
    onError: (error) => console.error(`Una venta falló: ${firstLine(error)}`),
  });
  const result = verdict(run, { interrupted: stop.signal.aborted });
  exitCode = result.exitCode;
  if (run.saleTimes.length || run.failures.length) {
    const text = summaryText({ run, result, startedAt, endedAt: new Date() });
    fs.writeFileSync(summaryPath, text);
    console.log(`\n${text}\nResumen en ${summaryPath}`);
  } else {
    console.error('La prueba se detuvo antes de la primera venta.');
  }
} catch (error) {
  if (stop.signal.aborted) console.error('La prueba se detuvo antes de empezar a vender.');
  else console.error(`No se pudo correr la prueba: ${firstLine(error)}`);
  exitCode = 2;
} finally {
  await cleanUp();
}
process.exit(exitCode);
