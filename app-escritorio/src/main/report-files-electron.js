// Lo que pone Electron en la descarga de reportes: el diálogo para guardar y la conversión de la página en PDF.
import path from 'node:path';
import { BrowserWindow, dialog, session } from 'electron';
import { REPORT_FORMATS } from './report-files.js';
import { createPdfRenderer } from './pdf-render.js';

const SCHEME = 'vetreporte';

export function createReportFiles({ getWindow, documentsDir }) {
  // Sesión aparte, sin disco ni permisos: la página del reporte solo tiene texto. Se sirve por un esquema propio y no como
  // data: porque Chromium no abre direcciones de más de 2 MB, y un reporte de varios años las pasa.
  const pdfSession = session.fromPartition('reporte-pdf');
  pdfSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  pdfSession.setPermissionCheckHandler(() => false);
  pdfSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(`${SCHEME}://`) }));
  const pages = new Map();
  let next = 0;
  pdfSession.protocol.handle(SCHEME, (request) => {
    const html = pages.get(new URL(request.url).hostname);
    if (html === undefined) return new Response('', { status: 404 });
    return new Response(Buffer.from(html, 'utf8'), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  });

  let lastDir = documentsDir;

  return {
    async chooseSavePath({ defaultName, format }) {
      const { extension, filter } = REPORT_FORMATS[format];
      const options = {
        title: 'Guardar el reporte',
        defaultPath: path.join(lastDir, defaultName),
        buttonLabel: 'Guardar',
        filters: [{ name: filter, extensions: [extension] }],
      };
      const win = getWindow();
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return null;
      lastDir = path.dirname(result.filePath);
      return result.filePath;
    },

    renderPdf: createPdfRenderer({
      createWindow() {
        next += 1;
        const id = `r${next}`;
        const win = new BrowserWindow({
          show: false,
          webPreferences: { session: pdfSession, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
        });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event) => event.preventDefault());
        return {
          load(html) {
            pages.set(id, html);
            return win.loadURL(`${SCHEME}://${id}/`);
          },
          printToPDF: (options) => win.webContents.printToPDF(options),
          destroy() {
            pages.delete(id);
            if (!win.isDestroyed()) win.destroy();
          },
        };
      },
    }),
  };
}
