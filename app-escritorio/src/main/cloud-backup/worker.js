import { openDatabase } from '../db/database.js';
import { createErrorLog } from '../errors.js';
import { createCloudBackup, problemEntry } from './service.js';
import { createPeer } from './rpc.js';

// Proceso aparte del respaldo externo (plan, sección 5): abre su propia conexión a la base y corre el servicio, así
// armar y cifrar archivos no frena la venta. En Electron llega por utilityProcess (process.parentPort); las pruebas lo
// abren con child_process.fork.
function parentPort() {
  if (process.parentPort) {
    return {
      post: (message) => process.parentPort.postMessage(message),
      onMessage: (fn) => process.parentPort.on('message', (e) => fn(e.data)),
    };
  }
  return { post: (message) => process.send(message), onMessage: (fn) => process.on('message', fn) };
}

let db = null;
let service = null;
let logError = (entry) => console.error(entry.error);

// Un fallo que nadie atrapó se anota y cierra el proceso: el programa lo vuelve a abrir.
process.on('uncaughtException', (error) => {
  logError(problemEntry(error));
  process.exit(1);
});
process.on('unhandledRejection', (error) => logError(problemEntry(error)));

const handlers = {
  init(config) {
    try {
      db = openDatabase(config.dbFile);
      logError = createErrorLog({ getDb: () => db, dataDir: config.dataDir });
      service = createCloudBackup({
        db,
        queueDir: config.queueDir,
        accounts: config.protection ? cachedAccounts(config.account) : null,
        logError,
        endpoints: config.endpoints ?? undefined,
        openExternal: (url) => peer.request('openExternal', url),
        ...config.timing,
      });
      service.start();
    } catch (error) {
      logError(problemEntry(error));
      process.exit(1);
    }
    return true;
  },
  status: () => service.status(),
  connect: (args) => service.connect(args),
  cancelConnect: () => service.cancelConnect(),
  setRateLimit: (args) => service.setRateLimit(args),
  uploadNow: () => service.uploadNow(),
  requestPackage: () => service.requestPackage(),
  // Espera la vuelta en curso, cierra la base y termina.
  async stop() {
    await service?.stop();
    db?.close();
    process.exit(0);
  },
};

const peer = createPeer(parentPort(), handlers);

// La cuenta la descifra y la guarda el programa (safeStorage solo existe ahí). Aquí queda en memoria, y cada cambio se
// manda a guardar.
function cachedAccounts(initial) {
  let account = initial;
  return {
    load: () => account,
    async save(next) {
      await peer.request('saveAccount', next);
      account = next;
      return account;
    },
    update(changes) {
      if (!account) throw new Error('No hay cuenta configurada');
      account = { ...account, ...changes };
      peer.request('saveAccount', account).catch((error) => logError(problemEntry(error)));
      return account;
    },
  };
}
