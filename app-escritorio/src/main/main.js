import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, ipcMain, Menu, powerMonitor, protocol, safeStorage, session, shell, utilityProcess } from 'electron';
import { openDatabase } from './db/database.js';
import { CHECKPOINT_SCREEN, startBackgroundCheckpoints } from './db/checkpoints.js';
import { migrate, readMigrations } from './db/migrate.js';
import { backupDir, cloudDir, databasePath, hasDataDirOverride, resolveDataDir } from './paths.js';
import { backupBeforeMigrating, preUpdateFailure, scheduleDailyBackups } from './backup.js';
import { createApi } from './api.js';
import { createSessions, idleMinutesFrom } from './auth/sessions.js';
import { createErrorLog, UNEXPECTED_MESSAGE } from './errors.js';
import { APP_ORIGIN, APP_SCHEME, isAllowedRequest } from './security.js';
import { createAppFileHandler } from './app-protocol.js';
import { watchEventLoop } from './event-loop-watch.js';
import { afterFirstLoad } from './after-load.js';
import { settleWithin } from './shutdown.js';
import { createMainWindow } from './window.js';
import { createReloadLimit } from './reload-limit.js';
import { createElectronPrinter } from './printer-electron.js';
import { createFolderPrinter, testPrintersDir } from './folder-printer.js';
import { createReportFiles } from './report-files-electron.js';
import { problemEntry } from './cloud-backup/service.js';
import { createAccountStore, electronProtection } from './cloud-backup/account.js';
import { superviseCloudBackup } from './cloud-backup/rpc.js';
import { testCloud } from './cloud-backup/test-cloud.js';
import { exitAfterUpdate, isUpdateRun, runUpdate, UPDATE_EXIT } from './update.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_DIR = path.join(here, '..', 'renderer');
const CLOUD_WORKER = path.join(here, 'cloud-backup', 'worker.js');
const TITLE = 'Veterinaria Castro';

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const dataDir = resolveDataDir({ userDataDir: app.getPath('userData') });
// Con otra carpeta de datos, Electron guarda ahí también lo suyo y el candado de abajo queda por carpeta.
if (hasDataDirOverride()) app.setPath('userData', path.join(dataDir, 'electron'));

let db = null;
let appFiles = null;
// Antes de abrir la base, o si deja de responder, los errores van a errores.log en la carpeta de datos.
const logError = createErrorLog({ getDb: () => db, dataDir });
process.on('uncaughtException', (error) => logError({ source: 'main', error }));
process.on('unhandledRejection', (error) => logError({ source: 'main', error }));

// Una sola ventana por carpeta de datos: dos copias abiertas escribirían a la vez en la misma base.
const updating = isUpdateRun();
if (!app.requestSingleInstanceLock()) {
  if (updating) app.exit(UPDATE_EXIT.running);
  else app.quit();
} else if (updating) {
  app.whenReady().then(() =>
    exitAfterUpdate({
      run: () => runUpdate({ file: databasePath(dataDir), backupDir: backupDir(dataDir), logError }),
      exit: (code) => app.exit(code),
      logError,
    }),
  );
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

  appFiles = createAppFileHandler({ rendererDir: RENDERER_DIR, logError });
  protocol.handle(APP_SCHEME, appFiles);
}

// Respaldo externo silencioso (plan, sección 5), en un proceso aparte con prioridad baja de CPU. La cuenta se descifra
// y se guarda aquí, porque safeStorage solo existe en este proceso. Las pruebas lo apuntan a una nube de mentira con
// VETCASTRO_NUBE_PRUEBA.
function startCloudBackup() {
  const dir = cloudDir(dataDir);
  const test = testCloud();
  const protection = test?.protection ?? electronProtection(safeStorage);
  const accounts = protection
    ? createAccountStore({ dir, ...protection, onUnreadable: (error) => logError(problemEntry(Object.assign(error, { kind: 'account' }))) })
    : null;
  return superviseCloudBackup({
    spawn() {
      const child = utilityProcess.fork(CLOUD_WORKER, [], { serviceName: 'tareas', stdio: 'ignore' });
      child.on('spawn', () => {
        try {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
        } catch (error) {
          logError(problemEntry(error));
        }
      });
      return {
        post: (message) => child.postMessage(message),
        onMessage: (fn) => child.on('message', fn),
        onExit: (fn) => child.on('exit', fn),
        kill: () => child.kill(),
      };
    },
    init: () => ({
      dbFile: databasePath(dataDir),
      dataDir,
      queueDir: path.join(dir, 'cola'),
      protection: Boolean(accounts),
      account: accounts?.load() ?? null,
      endpoints: test?.endpoints ?? null,
      timing: test?.timing ?? {},
    }),
    handlers: {
      saveAccount: (account) => {
        accounts.save(account);
        return true;
      },
      openExternal: (url) => (test?.openExternal ?? ((target) => shell.openExternal(target)))(url),
    },
    logError,
  });
}

function start() {
  let mainWindow;
  let backups = null;
  let dailyBackupStart = null;
  let cloudBackup = null;
  let eventLoop = null;
  let checkpoints = null;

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

    try {
      checkpoints = startBackgroundCheckpoints({ db, file: databasePath(dataDir), logError });
    } catch (error) {
      // Sin el hilo, la base sigue con el checkpoint automático dentro de las escrituras.
      logError({ source: 'main', screen: CHECKPOINT_SCREEN, error });
    }

    // Empieza después de migrar: la copia previa y la migración detienen el proceso a propósito en cada actualización.
    eventLoop = watchEventLoop({ logError });
    powerMonitor.on('suspend', () => eventLoop.pause());
    powerMonitor.on('resume', () => eventLoop.resume());

    lockDownSession();

    const printersDir = testPrintersDir();
    const printer = printersDir
      ? createFolderPrinter(printersDir)
      : createElectronPrinter({ getWebContents: () => mainWindow?.webContents });
    try {
      cloudBackup = startCloudBackup();
    } catch (error) {
      // Sin respaldo externo la sucursal sigue trabajando igual; solo queda la línea en el log.
      logError(problemEntry(error));
    }
    const api = createApi({
      db,
      version: app.getVersion(),
      logError,
      sessions: createSessions({ db, idleMinutes: idleMinutesFrom() }),
      printer,
      reportFiles: createReportFiles({ getWindow: () => mainWindow, documentsDir: app.getPath('documents') }),
      cloudBackup: cloudBackup ?? undefined,
    });
    ipcMain.handle('api', (event, name, args) => {
      // Solo responde a las pantallas de la propia app.
      if (!event.senderFrame?.url?.startsWith(`${APP_ORIGIN}/`)) {
        logError({ source: 'main', screen: 'ipc', error: new Error(`Pedido rechazado desde ${event.senderFrame?.url}`) });
        return { ok: false, message: UNEXPECTED_MESSAGE };
      }
      return eventLoop.track(name, () => api.call(name, args, { screen: screenOf(event.sender) }));
    });

    mainWindow = createMainWindow({ title: TITLE });
    // En el CI de Windows, las ventanas en blanco coincidieron con la copia diaria corriendo al arrancar (pasos
    // síncronos, fsync y disco ocupado); por eso empieza después de la primera carga.
    dailyBackupStart = afterFirstLoad(mainWindow.webContents, () => {
      backups = scheduleDailyBackups({ db, dir: backupDir(dataDir), logError });
    });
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
  // Antes de cerrar la base espera la copia diaria en curso y la vuelta del respaldo (este la corta a los 10 s).
  // Un segundo will-quit durante la espera no vuelve a detener las tareas ni crea otro tope.
  let stopping = null;
  let tasksStopped = false;
  app.on('will-quit', (event) => {
    dailyBackupStart?.cancel();
    if (!tasksStopped && (cloudBackup || backups || checkpoints)) {
      event.preventDefault();
      stopping ??= settleWithin([cloudBackup?.stop(), backups?.stop(), checkpoints?.stop()]).finally(() => {
        tasksStopped = true;
        // Si las tareas ya habían terminado, esto corre dentro del mismo will-quit y Electron ignora ahí un app.quit().
        setImmediate(() => app.quit());
      });
      return;
    }
    eventLoop?.stop();
    appFiles?.stop();
    db?.close();
  });
}
