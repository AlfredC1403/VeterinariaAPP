// Impresión directa en una impresora instalada en Windows, sin ventana de diálogo (plan, Fase 8).
import { BrowserWindow, session } from 'electron';
import { createTicketPrinter } from './ticket-printer.js';

export function createElectronPrinter({ getWebContents }) {
  // Sesión aparte, sin disco ni permisos: la página del ticket solo tiene texto y no carga nada.
  const ticketSession = session.fromPartition('ticket');
  ticketSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  ticketSession.setPermissionCheckHandler(() => false);
  ticketSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }));

  async function createWindow(html) {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { session: ticketSession, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    } catch (error) {
      win.destroy();
      throw error;
    }
    return {
      print: (options, callback) => win.webContents.print(options, callback),
      destroy: () => {
        if (!win.isDestroyed()) win.destroy();
      },
    };
  }

  return createTicketPrinter({
    createWindow,
    async listPrinters() {
      const contents = getWebContents();
      if (!contents) return [];
      const printers = await contents.getPrintersAsync();
      return printers.map((p) => ({ name: p.name, isDefault: p.isDefault === true }));
    },
  });
}
