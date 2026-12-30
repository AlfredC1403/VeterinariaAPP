// Fase 14: genera las capturas del manual en src/renderer/img/manual/, una por página de la ayuda, con los datos de
// demostración. Cada escena abre la app con su propia copia de la base, así ninguna depende de lo que hizo otra.
// Uso (Linux): xvfb-run -a -s "-screen 0 1920x1080x24" node herramientas/manual/capturas.js [--solo clave1,clave2]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { launchApp, makeTempRoot, signIn, fakeApiResponses, APP_DIR } from '../../test/e2e/helpers.js';
import { getSale } from '../../src/main/sales.js';
import { openDatabase } from '../../src/main/db/database.js';
import { ticketRows } from '../../src/renderer/js/shared/ticket.js';
import { ticketHtml } from '../../src/main/ticket-page.js';
import { DEMO_BRANCH, demoClockProblem, seedDemo } from './datos-demo.js';
import { SCENES } from './escenas.js';
import { MANUAL_IMAGE_DIR, manualImageFile } from '../../src/renderer/js/help/images.js';

// Pantalla de 1366x768 con la escala de Windows al 100 %, la más común en las sucursales.
const SIZE = { width: 1366, height: 768 };
const DIALOG_MARGIN = 24;
// Alto máximo de una captura larga, como un reporte con varias tablas.
const TALL_MAX = 2000;
const PRINTER = 'Térmica POS-80';
const OUT_DIR = path.join(APP_DIR, 'src', 'renderer', MANUAL_IMAGE_DIR);

const USAGE = 'Uso: node herramientas/manual/capturas.js [--solo clave1,clave2]';

function usageError(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

let values;
try {
  ({ values } = parseArgs({ options: { solo: { type: 'string' } } }));
} catch {
  usageError('Hay una opción que no se reconoce o le falta el valor.');
}
let only = null;
if (values.solo !== undefined) {
  only = new Set(
    values.solo
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean),
  );
  if (!only.size) usageError('--solo necesita al menos una clave.');
  const unknown = [...only].filter((k) => !SCENES.some((s) => s.key === k));
  if (unknown.length) usageError(`No existe la escena: ${unknown.join(', ')}`);
}
const scenes = SCENES.filter((s) => !only || only.has(s.key));
const clockProblem = demoClockProblem();
if (clockProblem) {
  console.error(clockProblem);
  process.exit(2);
}

const work = makeTempRoot('vetcastro-manual-');
// Guarda la promesa: si seedDemo falla, las demás escenas con esa base fallan con el mismo error sin volver a armarla.
const templates = {};
function template(todayCash) {
  templates[todayCash] ??= (async () => {
    const file = path.join(work.root, `demo-${todayCash ? 'caja' : 'sin-caja'}.db`);
    return { file, ids: await seedDemo(file, { todayCash }) };
  })();
  return templates[todayCash];
}

// Copia la base a una carpeta de datos nueva y abre la app; la carpeta se borra aunque falle el arranque.
async function withApp(file, prepare, run) {
  const { dataDir, remove } = makeTempRoot();
  let app;
  try {
    fs.copyFileSync(file, path.join(dataDir, 'veterinaria.db'));
    prepare?.(path.join(dataDir, 'veterinaria.db'));
    let page;
    ({ app, page } = await launchApp(dataDir, { prepare: false, user: null, args: ['--force-device-scale-factor=1'] }));
    return await run(app, page);
  } finally {
    await app?.close().catch(() => {});
    remove();
  }
}

async function shoot(scene) {
  const { file, ids } = await template(scene.todayCash !== false);
  const out = path.join(OUT_DIR, manualImageFile(scene.key));
  if (scene.area === 'ticket') return shootTicket(file, ids, out);
  const setPrinter = (dbFile) => {
    const db = openDatabase(dbFile);
    db.prepare('UPDATE branch_settings SET printer_name = ? WHERE id = 1').run(PRINTER);
    db.close();
  };
  await withApp(file, scene.printer ? setPrinter : null, async (app, page) => {
    await app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(size.width, size.height);
    }, SIZE);
    if (scene.printer)
      await fakeApiResponses(app, { 'printer.list': { ok: true, value: { printers: [{ name: PRINTER, isDefault: true }] } } });
    const user = scene.user === undefined ? 'administrador' : scene.user;
    if (user) await signIn(page, user);
    await scene.run({ page, ids, mixedSale: ids.mixedSale });
    // Los avisos que confirman lo que hizo la escena taparían parte de la pantalla. Con una ventana abierta van dentro de ella.
    await page.evaluate(() => {
      document.querySelectorAll('.toasts > *, .modal-toasts > *').forEach((toast) => toast.remove());
      window.scrollTo(0, 0);
    });
    // Con el puntero encima, una fila o un botón saldrían resaltados: va a la barra de arriba, donde no hay nada.
    if (!scene.hover) await page.mouse.move(SIZE.width / 2, 8);
    // Una escena larga guarda la página entera, hasta un tope: las tablas de abajo también se ven.
    const height = scene.tall ? Math.min(TALL_MAX, await page.evaluate(() => document.documentElement.scrollHeight)) : SIZE.height;
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    const area = scene.area ?? 'content';
    if (area.startsWith('element:')) {
      await page.locator(area.slice('element:'.length)).screenshot({ path: out, caret: 'hide', animations: 'disabled' });
    } else {
      await page.screenshot({
        path: out,
        clip: await clipFor(page, area, height),
        fullPage: Boolean(scene.tall),
        caret: 'hide',
        animations: 'disabled',
      });
    }
  });
}

async function clipFor(page, area, height) {
  const full = { x: 0, y: 0, width: SIZE.width, height };
  if (area === 'window') return full;
  if (area === 'content') {
    const sidebar = await page.locator('.sidebar').boundingBox();
    return { x: sidebar.width, y: 0, width: SIZE.width - sidebar.width, height };
  }
  const box = await page.locator('.modal-backdrop .modal').last().boundingBox();
  const x = Math.max(0, box.x - DIALOG_MARGIN);
  const y = Math.max(0, box.y - DIALOG_MARGIN);
  return {
    x,
    y,
    width: Math.min(SIZE.width, box.x + box.width + DIALOG_MARGIN) - x,
    height: Math.min(SIZE.height, box.y + box.height + DIALOG_MARGIN) - y,
  };
}

// El ticket de 80 mm de la venta con descuento y pago mixto, como sale de la impresora.
async function shootTicket(file, ids, out) {
  const db = openDatabase(file);
  const sale = getSale(db, { id: ids.mixedSale.id });
  db.close();
  const html = ticketHtml(ticketRows(sale, { branchName: DEMO_BRANCH, widthMm: 80 }), 80);
  await withApp(file, null, async (app) => {
    const png = await app.evaluate(async ({ BrowserWindow }, page) => {
      // Sesión aparte: la de la app bloquea todo lo que no sea app://.
      const win = new BrowserWindow({
        show: false,
        width: 340,
        height: 1200,
        webPreferences: { partition: 'manual-ticket', zoomFactor: 1.5 },
      });
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
      const height = await win.webContents.executeJavaScript('document.querySelector("main").getBoundingClientRect().bottom + 16');
      win.setContentSize(Math.ceil(80 * 3.78 * 1.5), Math.ceil(height * 1.5));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const image = await win.webContents.capturePage();
      win.destroy();
      return image.toPNG().toString('base64');
    }, html);
    fs.writeFileSync(out, Buffer.from(png, 'base64'));
  });
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const failed = [];
try {
  for (const scene of scenes) {
    const started = Date.now();
    try {
      await shoot(scene);
      console.log(`${scene.key}: ${Date.now() - started} ms`);
    } catch (error) {
      failed.push(scene.key);
      console.error(`${scene.key}: no se pudo. ${error.message.split('\n')[0]}`);
    }
  }
} finally {
  work.remove();
}
if (failed.length) {
  console.error(`Faltan ${failed.length} capturas: ${failed.join(', ')}`);
  process.exitCode = 1;
}
