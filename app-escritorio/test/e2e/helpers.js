import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { _electron as electron } from 'playwright';
import { migrate } from '../../src/main/db/migrate.js';
import { runSetup } from '../../src/main/auth/sessions.js';
import { cashState, openCash } from '../../src/main/cash.js';
import { FALLBACK_LOG } from '../../src/main/errors.js';
import { SLOW_READ_SCREEN } from '../../src/main/app-protocol.js';
import { STALL_SCREEN } from '../../src/main/event-loop-watch.js';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// La carpeta de datos va dentro de una carpeta propia, que también guarda la carpeta de copias de al lado. remove()
// reintenta porque en Windows un archivo recién cerrado por la app sigue bloqueado un momento.
export function makeTempRoot(prefix = 'vetcastro-e2e-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(root, 'datos');
  fs.mkdirSync(dataDir);
  return { root, dataDir, remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

export function tempDataDir(t) {
  const { dataDir, remove } = makeTempRoot();
  t.after(remove);
  return dataDir;
}

// Abre la app con datos propios. La app se cierra antes de borrar la carpeta: en Windows no se borra un archivo abierto.
// seed(db) deja datos en la base ya preparada antes de abrir la app, por ejemplo la caja de ayer.
export async function launchTemp(t, { seed, ...options } = {}) {
  const { dataDir, remove } = makeTempRoot();
  let app;
  t.after(async () => {
    await app?.close().catch(() => {});
    remove();
  });
  if (seed) {
    await prepareDataDir(dataDir, { cash: options.cash ?? true });
    const db = new Database(path.join(dataDir, 'veterinaria.db'));
    try {
      seed(db);
    } finally {
      db.close();
    }
  }
  const launched = await launchApp(dataDir, options);
  app = launched.app;
  return { ...launched, dataDir };
}

export const PASSWORDS = { moises: 'clave-super-1', administrador: 'clave-admin-1', cajero: 'clave-cajero-1' };

// Deja la computadora preparada, como después del primer arranque, con las claves ya cambiadas. Con cash, también deja
// abierta la caja de hoy, para que las pruebas de fases anteriores vendan sin pasar por la apertura.
export async function prepareDataDir(dataDir, { cash = true } = {}) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  try {
    migrate(db);
    if (!db.prepare("SELECT 1 FROM users WHERE role = 'superadmin'").get()) {
      await runSetup(db, {
        branchName: 'Principal',
        superadminUsername: 'moises',
        superadminPassword: PASSWORDS.moises,
        adminPassword: PASSWORDS.administrador,
        cashierPassword: PASSWORDS.cajero,
      });
      db.prepare('UPDATE users SET must_change_password = 0').run();
    }
    if (cash && cashState(db, new Date()).state === 'none') {
      const cashier = db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get();
      openCash(db, { ...cashier, active: true }, { id: crypto.randomUUID(), openingFundCents: 0 });
    }
  } finally {
    db.close();
  }
}

export async function tryLogin(page, username, password) {
  await page.getByLabel('Usuario', { exact: true }).fill(username);
  await page.getByLabel('Clave', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

export async function signIn(page, username, password = PASSWORDS[username]) {
  await tryLogin(page, username, password);
  await page.waitForFunction(() => !document.querySelector('.login') && document.querySelector('main h1'), null, { timeout: 5000 });
}

// Entorno para abrir el programa con una carpeta de datos propia. Sin las variables de Node de quien corre la prueba:
// con ELECTRON_RUN_AS_NODE el programa arrancaría como Node y no como aplicación.
export function electronEnv(dataDir, extra = {}) {
  const env = { ...process.env, ...extra, VETCASTRO_DATA_DIR: dataDir };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

// Abre la app con una carpeta de datos propia de la prueba y devuelve la app y su ventana. Salvo que se pida otra cosa,
// la computadora ya está preparada y entra el administrador. Con executablePath abre el programa empaquetado.
// args son opciones de Chromium, por ejemplo la escala de pantalla.
export async function launchApp(
  dataDir,
  { executablePath, user = 'administrador', prepare = true, cash = true, env: extraEnv = {}, args = [] } = {},
) {
  // Momento de cada etapa del arranque, en ms desde el inicio: si falla, dicen dónde se fue el tiempo.
  const started = Date.now();
  const stages = [];
  const mark = (name) => stages.push(`${name} ${Date.now() - started} ms`);
  if (prepare) await prepareDataDir(dataDir, { cash });
  mark('datos preparados');
  const env = electronEnv(dataDir, extraEnv);
  const app = await electron.launch(executablePath ? { executablePath, args, env } : { args: [...args, APP_DIR], env });
  mark('programa abierto');
  // Si la ventana no llega a mostrarse, el programa se cierra aquí: nadie más tiene cómo cerrarlo, y abierto deja la corrida
  // de pruebas esperando hasta que el CI la cancela.
  let page;
  const logs = [];
  const mainOutput = [];
  const pending = new Set();
  const stderr = app.process().stderr;
  const onStderr = (chunk) => mainOutput.push(String(chunk));
  const onRequest = (request) => pending.add(request.url());
  const onRequestFinished = (request) => pending.delete(request.url());
  const onRequestFailed = (request) => {
    pending.delete(request.url());
    logs.push(`falló ${request.url()}: ${request.failure()?.errorText}`);
  };
  stderr?.on('data', onStderr);
  try {
    page = await app.firstWindow();
    mark('primera ventana');
    page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`));
    page.on('request', onRequest);
    page.on('requestfinished', onRequestFinished);
    page.on('requestfailed', onRequestFailed);
    await waitForHeading(page, mark);
    if (prepare && user) await signIn(page, user);
    stderr?.off('data', onStderr);
    page.off('request', onRequest);
    page.off('requestfinished', onRequestFinished);
    page.off('requestfailed', onRequestFailed);
    mainOutput.length = 0;
    pending.clear();
    return { app, page };
  } catch (error) {
    // Lo que mostraba la ventana, lo que no terminó de cargar, si el programa contesta y su log dicen dónde se detuvo.
    mark('falla');
    const shown = page ? await windowState(app, page, started) : 'sin ventana';
    await app.close().catch(() => {});
    const appLog = (() => {
      try {
        return errorLog(dataDir, { withDiagnostics: true })
          .slice(-5)
          .map((row) => `${row.screen}: ${row.message}`);
      } catch (logError) {
        return [`sin log: ${logError.message}`];
      }
    })();
    error.message +=
      `\nEtapas: ${stages.join(', ')}` +
      `\nVentana: ${shown}\nConsola: ${logs.slice(-10).join(' / ')}\nSin terminar de cargar: ${[...pending].join(', ')}` +
      `\nLog de la app: ${appLog.join(' / ')}\n${FALLBACK_LOG}: ${fallbackLog(dataDir).join(' / ')}` +
      `\nSalida del programa: ${mainOutput.join('').slice(-1000)}`;
    throw error;
  }
}

// Con la ventana congelada page.evaluate no vuelve nunca: cada lectura tiene su límite desde este lado.
function withLimit(promise, ms, timedOut) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => resolve(timedOut), ms);
  });
  return Promise.race([promise.catch((error) => `no se pudo leer: ${error.message.split('\n')[0]}`), limit]).finally(() =>
    clearTimeout(timer),
  );
}

// Espera main h1 y, mientras tanto, pregunta cada segundo por fuera de waitForSelector si ya está en la página: si
// apareció mucho antes de que la espera se rinda, el problema está en la espera y no en el arranque.
async function waitForHeading(page, mark) {
  let done = false;
  let timer = null;
  const ask = async () => {
    const seen = await withLimit(
      page.evaluate(() => Boolean(document.querySelector('main h1'))),
      1000,
      'sin respuesta',
    );
    if (done) return;
    if (seen === true) mark('main h1 en la página (consulta aparte)');
    else timer = setTimeout(askLater, 1000);
  };
  const askLater = () => ask().catch(() => {});
  timer = setTimeout(askLater, 1000);
  try {
    await page.waitForSelector('main h1');
    mark('main h1 visible');
  } finally {
    // Sin esperar la consulta en curso: al terminar bien, el arranque no paga su segundo de espera.
    done = true;
    clearTimeout(timer);
  }
}

async function windowState(app, page, started) {
  const [text, ipc, main, timing, windows] = await Promise.all([
    withLimit(
      page.evaluate(() => document.body?.innerText.slice(0, 300) ?? 'sin body'),
      8000,
      'la ventana no contesta en 8 s',
    ),
    withLimit(
      page.evaluate(async () => {
        if (typeof window.api?.call !== 'function') return 'sin window.api';
        try {
          await window.api.call('setup.status');
          return 'contesta';
        } catch (error) {
          return `falla: ${error.message}`;
        }
      }),
      8000,
      'no contesta en 8 s',
    ),
    // Qué tiene pendiente el proceso principal: muchas FSReqPromise sin terminar apuntan al grupo de hilos de Node.
    withLimit(
      app.evaluate(() => process.getActiveResourcesInfo().join(', ')),
      8000,
      'no contesta en 8 s',
    ),
    // Tiempos de la página, en ms desde que launchApp empezó: navegación, DOMContentLoaded, load y primer dibujo.
    withLimit(
      page.evaluate((origin) => {
        const at = (ms) => (ms === undefined || ms === 0 ? 'no' : `${Math.round(performance.timeOrigin + ms - origin)} ms`);
        const nav = performance.getEntriesByType('navigation')[0];
        const paint = performance.getEntriesByName('first-contentful-paint')[0];
        const heading = document.querySelector('main h1');
        return (
          `navegación ${Math.round(performance.timeOrigin - origin)} ms, DOMContentLoaded ${at(nav?.domContentLoadedEventEnd)}, load ${at(nav?.loadEventEnd)}, ` +
          `primer dibujo ${at(paint?.startTime)}, ${document.visibilityState}, ` +
          `main h1 ${heading ? (heading.checkVisibility() ? 'visible' : 'oculto') : 'no está'}`
        );
      }, started),
      8000,
      'no contesta en 8 s',
    ),
    // Una ventana que nunca se muestra (ready-to-show no llegó) no dibuja.
    withLimit(
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .map((win) => (win.isVisible() ? 'visible' : 'oculta'))
          .join(', '),
      ),
      8000,
      'no contesta en 8 s',
    ),
  ]);
  return (
    `${page.url()} | ${text} | el programa: ${ipc} | pendientes del proceso principal: ${main}` +
    ` | página: ${timing} | ventana: ${windows}`
  );
}

// Llama a la API desde la ventana, como lo hace una pantalla, y falla con el mensaje si la respuesta no es ok.
export const api = (page, name, args) =>
  page.evaluate(
    async ([n, a]) => {
      const response = await window.api.call(n, a);
      if (!response.ok) throw new Error(response.message);
      return response.value;
    },
    [name, args],
  );

export function readDb(dataDir, sql, ...params) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

export const heading = (page, text, timeout = 5000) =>
  page.waitForFunction((expected) => document.querySelector('main h1')?.textContent === expected, text, { timeout });

// Fila por el usuario exacto: "cajero" también aparece en la columna Puesto de otras filas.
export const rowOf = (page, username) =>
  page.locator('tbody tr', { has: page.locator('.user-login', { hasText: new RegExp(`^${username}$`) }) });

// menuName es el nombre del botón de arriba a la derecha, el de quien entró.
export async function signOut(page, menuName) {
  await page.getByRole('button', { name: menuName }).click();
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  await heading(page, 'Iniciar sesión');
}

export function waitForHash(page, hash) {
  return page.waitForFunction((expected) => location.hash === expected, hash, { timeout: 5000 });
}

export const goTo = (page, hash) => page.evaluate((h) => (location.hash = h), hash);

// Espera a que la pantalla ya esté dibujada, no solo a que cambie la dirección.
export async function waitForScreen(page, hash, title) {
  await waitForHash(page, hash);
  await page.waitForFunction((expected) => document.querySelector('main h1')?.textContent === expected, title, { timeout: 5000 });
}

// La ventana de la venta guardada no hace caso al Enter en los primeros instantes: se repite hasta que cierra.
export async function closeSaved(page, saved) {
  for (let tries = 0; tries < 30 && (await saved.count()); tries += 1) {
    await page.keyboard.press('Enter');
    await saved.waitFor({ state: 'detached', timeout: 100 }).catch(() => {});
  }
  await saved.waitFor({ state: 'detached' });
}

// Últimas líneas de errores.log: ahí va lo que el programa no pudo guardar en la base.
function fallbackLog(dataDir) {
  try {
    return fs.readFileSync(path.join(dataDir, FALLBACK_LOG), 'utf8').trim().split('\n').slice(-5);
  } catch (error) {
    return [error.code === 'ENOENT' ? 'no existe' : `no se pudo leer: ${error.message}`];
  }
}

// Detenciones y lecturas lentas dependen de lo cargado que esté el equipo: no cuentan como error de la app.
const DIAGNOSTIC_SCREENS = new Set([STALL_SCREEN, SLOW_READ_SCREEN]);
// waitForLog vuelve a leer el log muchas veces: cada línea de diagnóstico se imprime una sola vez para el CI.
const printedDiagnostics = new Set();

export function errorLog(dataDir, { withDiagnostics = false } = {}) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    const rows = db.prepare('SELECT screen, source, message, detail FROM error_log ORDER BY id').all();
    if (withDiagnostics) return rows;
    rows.forEach((row, position) => {
      const key = `${dataDir}#${position}`;
      if (!DIAGNOSTIC_SCREENS.has(row.screen) || printedDiagnostics.has(key)) return;
      printedDiagnostics.add(key);
      console.warn(`Diagnóstico en ${dataDir}: ${row.message}`);
    });
    return rows.filter((row) => !DIAGNOSTIC_SCREENS.has(row.screen));
  } finally {
    db.close();
  }
}

export async function waitForLog(dataDir, count) {
  for (let i = 0; i < 50; i += 1) {
    const rows = errorLog(dataDir);
    if (rows.length >= count) return rows;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return errorLog(dataDir);
}

export function auditLog(dataDir) {
  const db = new Database(path.join(dataDir, 'veterinaria.db'), { readonly: true });
  try {
    return db.prepare('SELECT action, username, after_value FROM audit_log ORDER BY id').all();
  } finally {
    db.close();
  }
}

// Hace que los pedidos nombrados respondan lo que se pasa, para ver los avisos de la pantalla; {} quita los cambios.
// { hold: true } retiene el pedido hasta la siguiente llamada, que lo deja seguir con la respuesta real.
// Desde la primera llamada cuenta los pedidos que llegan, para leerlos con apiCalls.
// Envuelve el handle ya registrado con el mapa interno de ipcMain: Electron no tiene otra forma de hacerlo.
export async function fakeApiResponses(app, responses) {
  await app.evaluate(({ ipcMain }, fakes) => {
    globalThis.fakeApi = fakes;
    globalThis.releaseHeld?.();
    globalThis.held = new Promise((resolve) => (globalThis.releaseHeld = resolve));
    if (globalThis.fakeApiInstalled) return;
    globalThis.fakeApiInstalled = true;
    const original = ipcMain._invokeHandlers.get('api');
    globalThis.apiCalls = {};
    ipcMain._invokeHandlers.set('api', async (event, name, args) => {
      globalThis.apiCalls[name] = (globalThis.apiCalls[name] ?? 0) + 1;
      const fake = globalThis.fakeApi[name];
      if (fake?.hold) await globalThis.held;
      else if (fake) return fake;
      return original(event, name, args);
    });
  }, responses);
}

export const apiCalls = (app, name) => app.evaluate((_, n) => globalThis.apiCalls?.[n] ?? 0, name);

// Contraste WCAG entre dos colores rgb(r, g, b).
export function contrast(a, b) {
  const luminance = (rgb) => {
    const [r, g, bl] = rgb
      .match(/\d+/g)
      .map(Number)
      .map((c) => c / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
