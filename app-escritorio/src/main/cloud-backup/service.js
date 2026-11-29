import { UserError } from '../errors.js';
import { DEFAULT_TIME_ZONE, formatDate } from '../../renderer/js/shared/format.js';
import { CloudError, createDrive, GOOGLE } from './drive.js';
import { authorize } from './oauth.js';
import { checkPublicKey } from './envelope.js';
import { createQueue } from './queue.js';
import { uploadItem, sleep as defaultSleep } from './uploader.js';
import { planCleanup } from './cleanup.js';
import { baseDue, discardChanges, dropUnrecorded, makeBase, makePackage, readState, requestBase } from './local.js';
import {
  CLOUD_AUTH_FAILED,
  CLOUD_CLIENT_ID_MISSING,
  CLOUD_CLIENT_SECRET_MISSING,
  CLOUD_KEY_INVALID,
  CLOUD_NO_PROTECTION,
  CLOUD_RATE_INVALID,
  CLOUD_RATE_MAX,
  CLOUD_RATE_MIN,
} from '../../renderer/js/shared/cloud.js';

export const LOG_SCREEN = 'respaldo nube';
export const ROOT_FOLDER = 'Veterinaria Castro respaldos';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Permiso vencido o cuenta llena no se arreglan solos en minutos: se vuelve a probar cada 6 horas.
const LONG_WAIT = 6 * HOUR;

// Respaldo silencioso (plan, sección 5): arma paquetes y copias base, los sube de a uno con límite de velocidad y
// anota los fallos solo en el log. Nada de esto llega a las pantallas, salvo la del superadmin.
export function createCloudBackup({
  db,
  queueDir,
  accounts,
  logError,
  fetch = globalThis.fetch,
  endpoints = GOOGLE,
  openExternal = async () => {
    throw new Error('Sin navegador');
  },
  now = () => new Date(),
  sleep = defaultSleep,
  intervalMs = 5 * MINUTE,
  startDelayMs = MINUTE,
  pauseMs = 5000,
  packageEveryMs = 3 * HOUR,
  quietMs = 20 * MINUTE,
  overflowDays = 30,
  timeZone = DEFAULT_TIME_ZONE,
}) {
  const queue = createQueue(queueDir);
  queue.removeTemps();
  dropUnrecorded(db, queue);
  let running = null;
  let stopped = false;
  let timers = [];
  let controller = new AbortController();
  let backoffUntil = 0;
  let failures = 0;
  let packageRequested = false;
  let discardOnNextBase = false;
  const logged = new Set();

  // El mismo problema se anota una vez por día local, no en cada intento.
  function log(error) {
    const key = `${formatDate(now(), timeZone)} ${error?.kind ?? 'error'} ${error?.message}`;
    if (logged.has(key)) return;
    logged.add(key);
    logError({ source: 'main', screen: LOG_SCREEN, error });
  }

  function loadAccount() {
    return accounts ? accounts.load() : null;
  }

  function quiet(at) {
    const last = db.prepare('SELECT max(created_at) FROM sales').pluck().get();
    return !last || at.getTime() - new Date(last).getTime() >= quietMs;
  }

  async function localJobs(account) {
    const at = now();
    const local = { db, queue, publicKeyPem: account.publicKeyPem, now: at };
    const oldest = queue.list().find((item) => item.kind === 'paquete');
    // Una cola de más de un mes se reemplaza por una copia base: sube menos y la cola no crece sin fin.
    if (oldest && at.getTime() - oldest.createdAt.getTime() >= overflowDays * DAY) {
      requestBase(db);
      discardOnNextBase = true;
    }
    const state = readState(db);
    if (baseDue(db, at) && (state.baseSeq === null || quiet(at))) {
      await makeBase(local);
      if (discardOnNextBase) queue.discardBefore(readState(db).baseSeq);
      discardOnNextBase = false;
      return;
    }
    if (state.baseSeq === null) return;
    const due = !state.lastPackageAt || at.getTime() - new Date(state.lastPackageAt).getTime() >= packageEveryMs;
    if (packageRequested || due) {
      packageRequested = false;
      await makePackage(local);
    }
  }

  function branchFolderName() {
    const name = db.prepare('SELECT branch_name FROM branch_settings WHERE id = 1').pluck().get();
    return `${name} ${readState(db).installId.slice(0, 8)}`;
  }

  // La carpeta de la sucursal. Si alguien la borró a mano, se crea otra y se arma una copia base nueva: lo que estaba
  // en la cola dependía de lo que se perdió.
  function folderLost(error) {
    log(error);
    requestBase(db);
    discardOnNextBase = true;
    accounts.update({ folderId: null });
  }

  async function folderFor(account, drive) {
    if (account.folderId) {
      if (await drive.folderExists(account.folderId)) return account.folderId;
      folderLost(
        new CloudError('missing-folder', `La carpeta ${account.folderName} ya no está en la nube: se crea otra con una copia base`),
      );
      return null;
    }
    const root = await drive.ensureFolder(ROOT_FOLDER);
    const folderName = branchFolderName();
    const folderId = await drive.ensureFolder(folderName, root);
    accounts.update({ folderId, folderName });
    return folderId;
  }

  async function uploadAll(account) {
    const signal = controller.signal;
    const drive = createDrive({ account, fetch, endpoints, now: () => now().getTime(), signal });
    const folderId = await folderFor(account, drive);
    if (!folderId) return;
    for (const item of queue.list()) {
      if (stopped) return;
      const bytesPerSecond = readState(db).rateLimitKbps * 1024;
      const uploaded = await uploadItem({ drive, queue, item, folderId, bytesPerSecond, sleep, now: () => now().getTime(), signal });
      queue.remove(item.name);
      db.prepare('UPDATE cloud_backup_state SET confirmed_name = ?, confirmed_at = ? WHERE id = 1').run(uploaded.name, now().toISOString());
      if (item.kind === 'base') {
        for (const file of planCleanup(await drive.listFolder(folderId))) await drive.trash(file.id);
      }
      await sleep(pauseMs, signal);
    }
  }

  function handleUploadError(error) {
    if (error?.name === 'AbortError' || stopped) return;
    if (error?.kind === 'missing-folder') {
      folderLost(error);
      return;
    }
    if (error?.kind === 'auth' || error?.kind === 'quota') {
      backoffUntil = now().getTime() + LONG_WAIT;
    } else {
      failures += 1;
      backoffUntil = now().getTime() + Math.min(5 * MINUTE * 2 ** (failures - 1), HOUR);
    }
    log(error);
  }

  async function round({ force }) {
    const account = loadAccount();
    if (!account?.publicKeyPem) {
      discardChanges(db);
      return;
    }
    await localJobs(account);
    if (!account.refreshToken || (!force && now().getTime() < backoffUntil)) return;
    try {
      await uploadAll(loadAccount());
      failures = 0;
      backoffUntil = 0;
    } catch (error) {
      handleUploadError(error);
    }
  }

  // Una vuelta a la vez. Un fallo inesperado va al log y la próxima vuelta lo intenta de nuevo (RD-35).
  function tick({ force = false } = {}) {
    if (stopped) return Promise.resolve();
    running ??= round({ force })
      .catch((error) => log(error))
      .finally(() => (running = null));
    return running;
  }

  function lastProblem() {
    const row = db.prepare('SELECT occurred_at, message FROM error_log WHERE screen = ? ORDER BY id DESC LIMIT 1').get(LOG_SCREEN);
    return row ? { occurredAt: row.occurred_at, message: row.message } : null;
  }

  function requiredText(value, message, field) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new UserError(message, { field });
    return text;
  }

  return {
    queue,
    tick,
    start() {
      timers = [setTimeout(() => tick(), startDelayMs), setInterval(() => tick(), intervalMs)];
      for (const timer of timers) timer.unref?.();
    },
    // Devuelve la vuelta en curso, para esperarla antes de cerrar la base.
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      controller.abort();
      return running ?? Promise.resolve();
    },
    // Después de un cierre de caja: el paquete se arma en la próxima vuelta, que se adelanta.
    requestPackage() {
      packageRequested = true;
      setTimeout(() => tick(), 0).unref?.();
    },
    status() {
      const account = loadAccount();
      const state = readState(db);
      const items = queue.list();
      return {
        protection: Boolean(accounts),
        connected: Boolean(account?.refreshToken),
        hasPublicKey: Boolean(account?.publicKeyPem),
        folderName: account?.folderName ?? null,
        clientId: account?.clientId ?? null,
        queueCount: items.length,
        queueBytes: items.reduce((sum, item) => sum + item.size, 0),
        oldestQueued: items[0]?.createdAt.toISOString() ?? null,
        confirmedName: state.confirmedName,
        confirmedAt: state.confirmedAt,
        baseAt: state.baseAt,
        lastPackageAt: state.lastPackageAt,
        rateLimitKbps: state.rateLimitKbps,
        nextAttemptAt: backoffUntil > now().getTime() ? new Date(backoffUntil).toISOString() : null,
        uploading: Boolean(running),
        lastProblem: lastProblem(),
      };
    },
    setRateLimit(args = {}) {
      const kbps = args.rateLimitKbps;
      if (!Number.isInteger(kbps)) throw new UserError(CLOUD_RATE_INVALID, { field: 'rateLimitKbps' });
      if (kbps < 10) throw new UserError(CLOUD_RATE_MIN, { field: 'rateLimitKbps' });
      if (kbps > 10000) throw new UserError(CLOUD_RATE_MAX, { field: 'rateLimitKbps' });
      db.prepare('UPDATE cloud_backup_state SET rate_limit_kbps = ? WHERE id = 1').run(kbps);
      return this.status();
    },
    // Pide el permiso en el navegador y guarda la cuenta. La primera subida es una copia base completa.
    async connect(args = {}) {
      if (!accounts) throw new UserError(CLOUD_NO_PROTECTION);
      const clientId = requiredText(args.clientId, CLOUD_CLIENT_ID_MISSING, 'clientId');
      const clientSecret = requiredText(args.clientSecret, CLOUD_CLIENT_SECRET_MISSING, 'clientSecret');
      let publicKeyPem;
      try {
        publicKeyPem = checkPublicKey(requiredText(args.publicKeyPem, CLOUD_KEY_INVALID, 'publicKeyPem'));
      } catch (error) {
        if (error instanceof UserError) throw error;
        throw new UserError(CLOUD_KEY_INVALID, { field: 'publicKeyPem' });
      }
      let refreshToken;
      try {
        refreshToken = await authorize({ clientId, clientSecret, openExternal, fetch, endpoints });
      } catch (error) {
        logError({ source: 'main', screen: LOG_SCREEN, error });
        throw new UserError(CLOUD_AUTH_FAILED);
      }
      const previous = loadAccount();
      accounts.save({
        clientId,
        clientSecret,
        refreshToken,
        publicKeyPem,
        folderId: previous?.folderId ?? null,
        folderName: previous?.folderName ?? null,
      });
      if (previous?.publicKeyPem !== publicKeyPem) requestBase(db);
      backoffUntil = 0;
      tick({ force: true });
      return this.status();
    },
    uploadNow() {
      backoffUntil = 0;
      tick({ force: true });
      return this.status();
    },
  };
}
