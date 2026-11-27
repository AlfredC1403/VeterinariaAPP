import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDF_TIMEOUT_MS, createPdfRenderer } from '../../src/main/pdf-render.js';

// Reloj falso: los temporizadores se disparan solo con fire().
function fakeTimers() {
  const timers = new Map();
  let next = 1;
  return {
    timers,
    setTimer(fn, ms) {
      const id = next++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    fire() {
      for (const [id, { fn }] of [...timers]) {
        timers.delete(id);
        fn();
      }
    },
  };
}

// Ventana falsa: load y printToPDF esperan a que la prueba las resuelva o las rechace.
function fakeWindow() {
  const win = { destroyed: 0, loaded: null, printed: null };
  win.load = (html) => {
    win.html = html;
    return new Promise((resolve, reject) => (win.loaded = { resolve, reject }));
  };
  win.printToPDF = (options) => {
    win.options = options;
    return new Promise((resolve, reject) => (win.printed = { resolve, reject }));
  };
  win.destroy = () => {
    win.destroyed += 1;
  };
  return win;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('el PDF sale en hoja carta con el pie y la ventana se cierra al terminar', async () => {
  const clock = fakeTimers();
  const win = fakeWindow();
  const render = createPdfRenderer({ createWindow: () => win, ...clock });
  const done = render('<p>hola</p>', { landscape: true, footer: '<div>pie</div>' });
  await tick();
  assert.equal(win.html, '<p>hola</p>');
  assert.equal([...clock.timers.values()][0].ms, PDF_TIMEOUT_MS);
  win.loaded.resolve();
  await tick();
  assert.deepEqual(win.options, {
    pageSize: 'Letter',
    landscape: true,
    printBackground: false,
    margins: { top: 0.5, bottom: 0.6, left: 0.4, right: 0.4 },
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div>pie</div>',
  });
  win.printed.resolve(Buffer.from('%PDF-'));
  assert.equal((await done).toString(), '%PDF-');
  assert.equal(win.destroyed, 1);
  assert.equal(clock.timers.size, 0);
});

test('si Chromium no termina a tiempo, la conversión falla, la ventana se cierra y un fallo tardío no rompe nada', async () => {
  const clock = fakeTimers();
  const win = fakeWindow();
  const render = createPdfRenderer({ createWindow: () => win, timeoutMs: 5000, ...clock });
  const done = render('<p>lento</p>', { landscape: false, footer: '' });
  await tick();
  clock.fire();
  await assert.rejects(done, /no terminó en 5000 ms/);
  assert.equal(win.destroyed, 1);
  // La carga rechaza después, al cerrarse la ventana: no queda un rechazo sin atender.
  win.loaded.reject(new Error('ERR_ABORTED'));
  await tick();
});

test('si la página no carga, el fallo llega con su detalle y la ventana se cierra', async () => {
  const clock = fakeTimers();
  const win = fakeWindow();
  const render = createPdfRenderer({ createWindow: () => win, ...clock });
  const done = render('<p>x</p>', { landscape: false, footer: '' });
  await tick();
  win.loaded.reject(new Error('ERR_FAILED'));
  await assert.rejects(done, /ERR_FAILED/);
  assert.equal(win.destroyed, 1);
  assert.equal(clock.timers.size, 0);
});
