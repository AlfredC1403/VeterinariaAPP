import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { businessRows, fileShop, sell, tempDir, testKeys } from './cloud-helpers.js';
import { startFakeDrive } from './fake-drive.js';
import { createAccountStore } from '../../src/main/cloud-backup/account.js';
import { superviseCloudBackup } from '../../src/main/cloud-backup/rpc.js';
import { UserError } from '../../src/main/errors.js';
import { CLOUD_RATE_MIN } from '../../src/renderer/js/shared/cloud.js';

const WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/main/cloud-backup/worker.js');
const identity = { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() };

async function until(check, message, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(message);
}

// El proceso aparte de verdad, abierto con child_process.fork en lugar de utilityProcess, con su propia conexión a la
// base. El programa (esta prueba) guarda la cuenta y anota lo que el proceso no puede.
test('el respaldo corre en un proceso aparte con su propia conexión, se reinicia solo y se detiene en orden', async (t) => {
  const dir = tempDir(t);
  const c = await fileShop(t, dir);
  const drive = await startFakeDrive(t);
  const accounts = createAccountStore({ dir: path.join(dir, 'cuenta'), ...identity });
  const logged = [];
  const children = [];
  const supervisor = superviseCloudBackup({
    spawn() {
      const child = fork(WORKER, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      children.push(child);
      return {
        post: (message) => child.send(message),
        onMessage: (fn) => child.on('message', fn),
        onExit: (fn) => child.on('exit', (code) => fn(code)),
        kill: () => child.kill('SIGKILL'),
      };
    },
    init: () => ({
      dbFile: c.file,
      dataDir: dir,
      queueDir: path.join(dir, 'cola'),
      protection: true,
      account: accounts.load(),
      endpoints: drive.endpoints,
      timing: { startDelayMs: 50, intervalMs: 200, pauseMs: 10 },
    }),
    handlers: {
      saveAccount: (account) => Boolean(accounts.save(account)),
      openExternal: (url) => drive.consent(url),
    },
    logError: (entry) => logged.push(entry),
    restartMs: 50,
  });
  t.after(() => supervisor.stop());

  const status = await supervisor.connect({ clientId: 'cliente', clientSecret: 'secreto', publicKeyPem: testKeys().publicKeyPem });
  assert.equal(status.connected, true);
  assert.equal(status.baseNext, true);
  assert.equal(accounts.load().refreshToken, 'permiso-1');
  await until(() => drive.folder('Principal') && drive.filesIn(drive.folder('Principal').id).includes('base-000001.vcr'), 'sin copia base');

  // Un error de validación llega a la pantalla con su campo; el proceso sigue igual.
  await assert.rejects(supervisor.setRateLimit({ rateLimitKbps: 5 }), (e) => e instanceof UserError && e.message === CLOUD_RATE_MIN);

  // Se cae el proceso: se anota, se abre otro con la cuenta guardada y sigue subiendo lo que arma el cierre de caja.
  const first = children[0];
  first.kill('SIGKILL');
  await until(() => children.length === 2 && children[1].connected, 'no se abrió de nuevo');
  assert.match(logged[0].error.message, /^\[unexpected\] El proceso del respaldo se cerró/);
  await until(async () => (await supervisor.status().catch(() => null))?.connected, 'el proceso nuevo no tiene la cuenta');
  sell(c);
  supervisor.requestPackage();
  await until(() => drive.filesIn(drive.folder('Principal').id).includes('paquete-000002.vcr'), 'sin paquete');
  await until(async () => (await supervisor.status()).queueCount === 0, 'la cola no se vació');

  const exited = new Promise((resolve) => children[1].on('exit', resolve));
  await supervisor.stop();
  assert.equal(await exited, 0);
  assert.equal(children.length, 2);
  assert.equal(logged.length, 1);
  // La base sigue abierta y sana en este proceso: lo que cerró el proceso del respaldo fue su propia conexión.
  assert.ok(businessRows(c.file).sales.length >= 1);
});
