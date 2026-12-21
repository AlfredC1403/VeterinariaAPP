import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    const inline = await page.evaluate(
      () =>
        new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => resolve([event.violatedDirective, window.inyectado ?? null]), {
            once: true,
          });
          const script = document.createElement('script');
          script.textContent = 'window.inyectado = 1;';
          document.body.append(script);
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
    const camera = await page.evaluate(() =>
      navigator.mediaDevices.getUserMedia({ video: true }).then(
        () => 'permitida',
        (error) => error.name,
      ),
    );
    assert.notEqual(camera, 'permitida');
  } finally {
    await app.close();
  }
});

test('la ventana no sale de la app ni abre otras ventanas', async (t) => {
  const { app, page } = await launchApp(tempDataDir(t));
  try {
    for (const url of ['https://example.com/', 'file:///etc/passwd', 'http://127.0.0.1:9/']) {
      await page.evaluate((target) => {
        location.href = target;
      }, url);
      await page.waitForTimeout(300);
      assert.match(page.url(), APP_PAGE, url);
      assert.equal(await page.evaluate(() => typeof window.api?.call), 'function', url);
    }
    const opened = await page.evaluate(
      () => window.open('https://example.com/') === null && window.open('app://local/index.html') === null,
    );
    assert.equal(opened, true);
    await page.waitForTimeout(300);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  } finally {
    await app.close();
  }
});
