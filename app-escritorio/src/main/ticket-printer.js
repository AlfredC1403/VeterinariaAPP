// Cola de impresión del ticket, sin Electron para poder probarla: createWindow abre una ventana oculta con la página
// del ticket y la devuelve con print(options, callback) y destroy().
import { ticketHtml, ticketPageSize } from './ticket-page.js';

// Si Windows no responde en este tiempo, la impresión se da por fallida y se ofrece reimprimir.
export const PRINT_TIMEOUT_MS = 30_000;

export function createTicketPrinter({
  createWindow,
  listPrinters,
  timeoutMs = PRINT_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  // Una impresión a la vez: dos tickets seguidos no se mezclan en la cola de Windows.
  let queue = Promise.resolve();
  // Ventana de la impresión en curso y cómo cortarla al cerrar la app.
  const running = new Map();

  async function printOnce({ printerName, widthMm, lines }) {
    const win = await createWindow(ticketHtml(lines, widthMm));
    try {
      await new Promise((resolve, reject) => {
        const stop = (error) => {
          clearTimer(timer);
          reject(error);
        };
        const timer = setTimer(() => stop(new Error(`La impresora ${printerName} no respondió`)), timeoutMs);
        running.set(win, stop);
        win.print(
          {
            silent: true,
            deviceName: printerName,
            printBackground: false,
            margins: { marginType: 'none' },
            pageSize: ticketPageSize(lines.length, widthMm),
          },
          (success, failureReason) => {
            clearTimer(timer);
            if (success) resolve();
            else reject(new Error(`No se imprimió en ${printerName}: ${failureReason}`));
          },
        );
      });
    } finally {
      running.delete(win);
      win.destroy();
    }
  }

  return {
    list: listPrinters,
    print(job) {
      const run = queue.then(() => printOnce(job));
      queue = run.catch(() => {});
      return run;
    },
    // Al cerrar la app no se espera a Windows: la impresión en curso se corta y su ventana se cierra.
    close() {
      for (const stop of running.values()) stop(new Error('La app se cerró mientras imprimía'));
    },
  };
}
