import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchApp, tempDataDir } from './helpers.js';

const APP_PAGE = /^app:\/\/local\/index\.html/;

test('la ventana corre aislada: sin Node, sin scripts propios, con la política de contenido y sin permisos del navegador', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    const prefs = await app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return {
        contextIsolation: p.contextIsolation,
        sandbox: p.sandbox,
        nodeIntegration: p.nodeIntegration,
        nodeIntegrationInSubFrames: p.nodeIntegrationInSubFrames ?? false,
        webviewTag: p.webviewTag ?? false,
        webSecurity: p.webSecurity ?? true,
      };
    });
    assert.deepEqual(prefs, {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
    });
    const globals = await page.evaluate(() => ({
      require: typeof require,
      process: typeof process,
      module: typeof module,
      Buffer: typeof Buffer,
      electron: typeof electron,
      api: Object.keys(window.api),
    }));
    assert.deepEqual(globals, {
      require: 'undefined',
      process: 'undefined',
      module: 'undefined',
      Buffer: 'undefined',
      electron: 'undefined',
      api: ['call'],
    });
    // Un script escrito dentro de la página (lo que dejaría un texto con HTML inyectado) no corre.
    // El script agregado corre al insertarse si la política lo deja pasar, así que la respuesta nunca queda pendiente.
    const inline = await page.evaluate(
      () =>
        new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => {
            if (event.blockedURI === 'inline') resolve([event.violatedDirective, window.inyectado ?? null]);
          });
          const script = document.createElement('script');
          script.textContent = 'window.inyectado = 1;';
          document.body.append(script);
          if (window.inyectado) resolve(['sin bloqueo', window.inyectado]);
        }),
    );
    assert.deepEqual(inline, ['script-src-elem', null]);
    const policy = await app.evaluate(async ({ net }) =>
      (await net.fetch('app://local/index.html')).headers.get('content-security-policy'),
    );
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /script-src 'self'(;|$)/);
    assert.match(policy, /connect-src 'none'/);
    // Un archivo fuera de la carpeta de pantallas no se sirve.
    const outside = await app.evaluate(async ({ net }) => (await net.fetch('app://local/..%2Fmain%2Fmain.js')).status);
    assert.equal(outside, 404);
    assert.equal(await page.evaluate(() => Notification.requestPermission()), 'denied');
    const permissions = await page.evaluate(() =>
      Promise.all(['camera', 'microphone', 'geolocation'].map((name) => navigator.permissions.query({ name }).then((p) => p.state))),
    );
    assert.deepEqual(permissions, ['denied', 'denied', 'denied']);
  } finally {
    await app.close();
  }
});

// Guarda en el proceso principal la próxima navegación pedida por la ventana y si la app la detuvo.
const watchNavigation = (app) =>
  app.evaluate(({ BrowserWindow }) => {
    globalThis.nextNavigation = new Promise((resolve) =>
      BrowserWindow.getAllWindows()[0].webContents.once('will-navigate', (event, url) =>
        resolve({ url, prevented: event.defaultPrevented }),
      ),
    );
  });

test('la ventana no sale de la app ni abre otras ventanas', async (t) => {
  const dataDir = tempDataDir(t);
  // Un archivo que existe en Windows y en Linux, para que el rechazo no se deba a que falta.
  const localFile = path.join(path.dirname(dataDir), 'local.html');
  fs.writeFileSync(localFile, '<p>fuera de la app</p>');
  const { app, page } = await launchApp(dataDir);
  try {
    for (const url of ['https://example.com/', 'http://127.0.0.1:9/']) {
      await watchNavigation(app);
      await page.evaluate((target) => {
        location.href = target;
      }, url);
      assert.deepEqual(await app.evaluate(() => globalThis.nextNavigation), { url, prevented: true });
      assert.match(page.url(), APP_PAGE, url);
      assert.equal(await page.evaluate(() => typeof window.api?.call), 'function', url);
    }
    // A un archivo local ni se llega a pedir la navegación: Chromium la corta en la ventana y lo avisa en la consola.
    const fileUrl = pathToFileURL(localFile).href;
    const refused = page.waitForEvent('console', (message) =>
      /Not allowed to load local resource: file:.*local\.html/.test(message.text()),
    );
    await page.evaluate((target) => {
      location.href = target;
    }, fileUrl);
    await refused;
    assert.match(page.url(), APP_PAGE);
    assert.equal(await page.evaluate(() => typeof window.api?.call), 'function');
    // El manejador de ventanas nuevas responde antes de que window.open devuelva: null es que la negó.
    const opened = await page.evaluate(() => [window.open('https://example.com/'), window.open('app://local/index.html')]);
    assert.deepEqual(opened, [null, null]);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  } finally {
    await app.close();
  }
});
