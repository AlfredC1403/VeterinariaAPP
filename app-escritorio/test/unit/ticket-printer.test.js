import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTicketPrinter, PRINT_TIMEOUT_MS } from '../../src/main/ticket-printer.js';

// Ventanas falsas: cada print queda pendiente hasta que la prueba lo termina con finish(success, motivo).
function fakeWindows() {
  const windows = [];
  return {
    windows,
    async createWindow(html) {
      const win = {
        html,
        options: null,
        destroyed: 0,
        finish: null,
        print(options, callback) {
          win.options = options;
          win.finish = callback;
        },
        destroy() {
          win.destroyed += 1;
        },
      };
      windows.push(win);
      return win;
    },
  };
}

// Reloj inyectable: los temporizadores corren solo cuando la prueba llama a fire().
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

const job = (printerName, rows = [{ text: 'Uno', style: 'normal' }]) => ({ printerName, widthMm: 80, rows });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('dos tickets seguidos salen en orden: el segundo espera a que termine el primero', async () => {
  const w = fakeWindows();
  const printer = createTicketPrinter({ createWindow: w.createWindow, listPrinters: async () => [] });
  const first = printer.print(job('Térmica', [{ text: 'Primero', style: 'normal' }]));
  const second = printer.print(job('Térmica', [{ text: 'Segundo', style: 'normal' }]));
  await tick();
  assert.equal(w.windows.length, 1);
  assert.match(w.windows[0].html, /Primero/);
  assert.deepEqual(
    { ...w.windows[0].options, pageSize: undefined },
    { silent: true, deviceName: 'Térmica', printBackground: false, margins: { marginType: 'none' }, pageSize: undefined },
  );
  assert.deepEqual(w.windows[0].options.pageSize, { width: 80000, height: 18400 });
  w.windows[0].finish(true);
  await first;
  await tick();
  assert.equal(w.windows.length, 2);
  assert.match(w.windows[1].html, /Segundo/);
  w.windows[1].finish(true);
  await second;
  assert.deepEqual(
    w.windows.map((win) => win.destroyed),
    [1, 1],
  );
});

test('un ticket que falla avisa el motivo, cierra su ventana y no traba la cola', async () => {
  const w = fakeWindows();
  const printer = createTicketPrinter({ createWindow: w.createWindow, listPrinters: async () => [] });
  const failed = printer.print(job('Térmica'));
  const next = printer.print(job('Térmica'));
  await tick();
  w.windows[0].finish(false, 'Printer is offline');
  await assert.rejects(failed, /No se imprimió en Térmica: Printer is offline/);
  assert.equal(w.windows[0].destroyed, 1);
  await tick();
  w.windows[1].finish(true);
  await next;
  assert.equal(w.windows[1].destroyed, 1);
});

test('si la ventana no se puede abrir, la impresión falla y la siguiente sale', async () => {
  const w = fakeWindows();
  let broken = true;
  const createWindow = async (html) => {
    if (broken) {
      broken = false;
      throw new Error('No cargó la página');
    }
    return w.createWindow(html);
  };
  const printer = createTicketPrinter({ createWindow, listPrinters: async () => [] });
  await assert.rejects(printer.print(job('Térmica')), /No cargó/);
  const next = printer.print(job('Térmica'));
  await tick();
  w.windows[0].finish(true);
  await next;
});

test('si Windows no responde en 30 segundos, la impresión se da por fallida y la cola sigue', async () => {
  const w = fakeWindows();
  const clock = fakeTimers();
  const printer = createTicketPrinter({ createWindow: w.createWindow, listPrinters: async () => [], ...clock });
  const stuck = printer.print(job('Térmica'));
  const next = printer.print(job('Térmica'));
  await tick();
  assert.deepEqual(
    [...clock.timers.values()].map((t) => t.ms),
    [PRINT_TIMEOUT_MS],
  );
  assert.equal(PRINT_TIMEOUT_MS, 30_000);
  clock.fire();
  await assert.rejects(stuck, /La impresora Térmica no respondió/);
  assert.equal(w.windows[0].destroyed, 1);
  // Si Windows contesta tarde, no cambia nada.
  w.windows[0].finish(true);
  await tick();
  w.windows[1].finish(true);
  await next;
  assert.equal(clock.timers.size, 0);
});

test('al cerrar la app la impresión en curso se corta, sin esperar a Windows', async () => {
  const w = fakeWindows();
  const clock = fakeTimers();
  const printer = createTicketPrinter({ createWindow: w.createWindow, listPrinters: async () => [], ...clock });
  printer.close();
  const running = printer.print(job('Térmica'));
  await tick();
  printer.close();
  await assert.rejects(running, /se cerró mientras imprimía/);
  assert.equal(w.windows[0].destroyed, 1);
  assert.equal(clock.timers.size, 0);
});

test('la lista de impresoras es la que da Windows', async () => {
  const printers = [{ name: 'Térmica', isDefault: true }];
  const printer = createTicketPrinter({ createWindow: fakeWindows().createWindow, listPrinters: async () => printers });
  assert.equal(await printer.list(), printers);
});
