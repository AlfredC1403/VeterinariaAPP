import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, ipcMain, Menu, protocol, safeStorage, session, shell } from 'electron';
import { openDatabase } from './db/database.js';
import { migrate, readMigrations } from './db/migrate.js';
import { backupDir, cloudDir, databasePath, hasDataDirOverride, resolveDataDir } from './paths.js';
import { backupBeforeMigrating, preUpdateFailure, scheduleDailyBackups } from './backup.js';
import { createApi } from './api.js';
import { createSessions, idleMinutesFrom } from './auth/sessions.js';
import { createErrorLog, UNEXPECTED_MESSAGE } from './errors.js';
import { APP_ORIGIN, APP_SCHEME, CONTENT_SECURITY_POLICY, contentType, isAllowedRequest, resolveAppFile } from './security.js';
import { createMainWindow } from './window.js';
import { createReloadLimit } from './reload-limit.js';
import { createElectronPrinter } from './printer-electron.js';
import { createFolderPrinter, testPrintersDir } from './folder-printer.js';
import { createReportFiles } from './report-files-electron.js';
import { createCloudBackup } from './cloud-backup/service.js';
import { createAccountStore, electronProtection } from './cloud-backup/account.js';
import { testCloud } from './cloud-backup/test-cloud.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_DIR = path.join(here, '..', 'renderer');
const TITLE = 'Veterinaria Castro';

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const dataDir = resolveDataDir({ userDataDir: app.getPath('userData') });
// Con otra carpeta de datos, Electron guarda ahí también lo suyo y el candado de abajo queda por carpeta.
if (hasDataDirOverride()) app.setPath('userData', path.join(dataDir, 'electron'));

let db = null;
// Antes de abrir la base, o si deja de responder, los errores van a errores.log en la carpeta de datos.
const logError = createErrorLog({ getDb: () => db, dataDir });
process.on('uncaughtException', (error) => logError({ source: 'main', error }));
process.on('unhandledRejection', (error) => logError({ source: 'main', error }));

// Una sola ventana por carpeta de datos: dos copias abiertas escribirían a la vez en la misma base.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

// Pantalla en la que estaba la persona, para el log: la parte de la dirección después de #.
function screenOf(webContents) {
  try {
    return new URL(webContents.getURL()).hash || null;
  } catch {
    return null;
  }
}

function lockDownSession() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (isAllowedRequest(details.url)) return callback({});
    logError({ source: 'main', screen: 'red', error: new Error(`Petición bloqueada: ${details.url}`) });
    callback({ cancel: true });
  });
  // Cámara, micrófono, notificaciones y demás: la app no los usa.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppFile(RENDERER_DIR, request.url);
    const body = file ? await fs.promises.readFile(file).catch(() => null) : null;
    if (!body) return new Response('No encontrado', { status: 404 });
    return new Response(body, {
      headers: { 'content-type': contentType(file), 'content-security-policy': CONTENT_SECURITY_POLICY },
    });
  });
}

// Respaldo externo silencioso (plan, sección 5). Las pruebas lo apuntan a una nube de mentira con VETCASTRO_NUBE_PRUEBA.
function startCloudBackup() {
  const dir = cloudDir(dataDir);
  const test = testCloud();
  const protection = test?.protection ?? electronProtection(safeStorage);
  const service = createCloudBackup({
    db,
    queueDir: path.join(dir, 'cola'),
    accounts: protection ? createAccountStore({ dir, ...protection }) : null,
    logError,
    endpoints: test?.endpoints,
    openExternal: test?.openExternal ?? ((url) => shell.openExternal(url)),
    ...test?.timing,
  });
  service.start();
  return service;
}

function start() {
  let mainWindow;
  let backups = null;
  let cloudBackup = null;

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      db = openDatabase(databasePath(dataDir));
      const migrations = readMigrations();
      try {
        await backupBeforeMigrating({ db, dir: backupDir(dataDir), migrations });
      } catch (error) {
        // Sin copia no se actualiza la base: la migración queda para el próximo arranque.
        const failure = preUpdateFailure(error);
        logError({ source: 'main', screen: failure.screen, error });
        db.close();
        db = null;
        dialog.showErrorBox(TITLE, failure.message);
        app.exit(1);
        return;
      }
      migrate(db, migrations);
    } catch (error) {
      db?.close();
      db = null;
      logError({ source: 'main', screen: 'inicio del programa', error });
      dialog.showErrorBox(
        TITLE,
        'No se pudo abrir la base de datos de la sucursal. Volver a abrir el programa; si sigue igual, avisar al administrador.',
      );
      app.exit(1);
      return;
    }

    lockDownSession();

    const printersDir = testPrintersDir();
    const printer = printersDir
      ? createFolderPrinter(printersDir)
      : createElectronPrinter({ getWebContents: () => mainWindow?.webContents });
    cloudBackup = startCloudBackup();
    const api = createApi({
      db,
      version: app.getVersion(),
      logError,
      sessions: createSessions({ db, idleMinutes: idleMinutesFrom() }),
      printer,
      reportFiles: createReportFiles({ getWindow: () => mainWindow, documentsDir: app.getPath('documents') }),
      cloudBackup,
    });
    ipcMain.handle('api', (event, name, args) => {
      // Solo responde a las pantallas de la propia app.
      if (!event.senderFrame?.url?.startsWith(`${APP_ORIGIN}/`)) {
        logError({ source: 'main', screen: 'ipc', error: new Error(`Pedido rechazado desde ${event.senderFrame?.url}`) });
        return { ok: false, message: UNEXPECTED_MESSAGE };
      }
      return api.call(name, args, { screen: screenOf(event.sender) });
    });

    backups = scheduleDailyBackups({ db, dir: backupDir(dataDir), logError });

    mainWindow = createMainWindow({ title: TITLE });
    mainWindow.on('closed', () => {
      mainWindow = null;
      printer.close?.();
    });
    const allowReload = createReloadLimit({ max: 3, windowMs: 60_000 });
    // Si la pantalla se cae, se vuelve a cargar sola: lo guardado está en la base (RD-35).
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      logError({ source: 'main', screen: 'ventana', error: new Error(`La pantalla se cerró: ${details.reason}`) });
      if (details.reason === 'clean-exit') return;
      if (allowReload()) {
        mainWindow?.reload();
        return;
      }
      dialog.showErrorBox(
        TITLE,
        'La pantalla se cerró varias veces seguidas. Lo que ya estaba guardado no se perdió. Volver a abrir el programa; si sigue igual, avisar al administrador.',
      );
      app.quit();
    });
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    backups?.stop();
    cloudBackup?.stop();
    db?.close();
  });
}
