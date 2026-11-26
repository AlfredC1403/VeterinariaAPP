// Impresión directa en una impresora instalada en Windows, sin ventana de diálogo (plan, Fase 8).
import { BrowserWindow, session } from 'electron';
import { ticketHtml, ticketPageSize } from './ticket-page.js';
import { ticketColumns } from '../renderer/js/shared/ticket.js';

// Si Windows no responde en este tiempo, la impresión se da por fallida y se ofrece reimprimir.
const PRINT_TIMEOUT_MS = 30_000;

export function createElectronPrinter({ getWebContents }) {
  // Sesión aparte, sin disco ni permisos: la página del ticket solo tiene texto y no carga nada.
  const ticketSession = session.fromPartition('ticket');
  ticketSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  ticketSession.setPermissionCheckHandler(() => false);
  ticketSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }));
  // Una impresión a la vez: dos tickets seguidos no se mezclan en la cola de Windows.
  let queue = Promise.resolve();

  async function printOnce({ printerName, widthMm, lines }) {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { session: ticketSession, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    try {
      const html = ticketHtml(lines, widthMm, ticketColumns(widthMm));
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`La impresora ${printerName} no respondió`)), PRINT_TIMEOUT_MS);
        win.webContents.print(
          {
            silent: true,
            deviceName: printerName,
            printBackground: false,
            margins: { marginType: 'none' },
            pageSize: ticketPageSize(lines.length, widthMm),
          },
          (success, failureReason) => {
            clearTimeout(timer);
            if (success) resolve();
            else reject(new Error(`No se imprimió en ${printerName}: ${failureReason}`));
          },
        );
      });
    } finally {
      win.destroy();
    }
  }

  return {
    async list() {
      const contents = getWebContents();
      if (!contents) return [];
      const printers = await contents.getPrintersAsync();
      return printers.map((p) => ({ name: p.name, isDefault: p.isDefault === true }));
    },
    print(job) {
      const run = queue.then(() => printOnce(job));
      queue = run.catch(() => {});
      return run;
    },
  };
}
