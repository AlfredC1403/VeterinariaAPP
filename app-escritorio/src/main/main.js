import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, ipcMain, Menu, protocol, session } from 'electron';
import { openDatabase } from './db/database.js';
import { migrate } from './db/migrate.js';
import { databasePath, resolveDataDir } from './paths.js';
import { createApi } from './api.js';
import { APP_SCHEME, CONTENT_SECURITY_POLICY, contentType, isAllowedRequest, resolveAppFile } from './security.js';
import { createMainWindow } from './window.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_DIR = path.join(here, '..', 'renderer');
const TITLE = 'Veterinaria Castro';

// Peticiones canceladas por no ser de la app. La prueba de punta a punta comprueba que queda vacía.
globalThis.blockedRequests = [];

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Una sola ventana por computadora: dos copias abiertas escribirían a la vez en la misma base.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  let db;
  let mainWindow;

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    try {
      db = openDatabase(databasePath(resolveDataDir({ userDataDir: app.getPath('userData') })));
      migrate(db);
    } catch (error) {
      console.error(error);
      dialog.showErrorBox(
        TITLE,
        'No se pudo abrir la base de datos de la sucursal. Cerrar el programa y volver a abrirlo; si sigue igual, llamar a soporte técnico.',
      );
      app.exit(1);
      return;
    }

    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      if (isAllowedRequest(details.url)) return callback({});
      globalThis.blockedRequests.push(details.url);
      callback({ cancel: true });
    });

    protocol.handle(APP_SCHEME, async (request) => {
      const file = resolveAppFile(RENDERER_DIR, request.url);
      const body = file ? await fs.promises.readFile(file).catch(() => null) : null;
      if (!body) return new Response('No encontrado', { status: 404 });
      return new Response(body, {
        headers: { 'content-type': contentType(file), 'content-security-policy': CONTENT_SECURITY_POLICY },
      });
    });

    const api = createApi({ db, version: app.getVersion() });
    ipcMain.handle('api', (_event, name, args) => api.call(name, args));

    mainWindow = createMainWindow({ title: TITLE });
    mainWindow.on('closed', () => (mainWindow = null));
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => db?.close());
}
