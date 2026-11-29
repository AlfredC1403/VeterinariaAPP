import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { busyDay, businessRows, fileShop, tempDir, testKeys } from './cloud-helpers.js';
import { startFakeDrive } from './fake-drive.js';
import { createAccountStore } from '../../src/main/cloud-backup/account.js';
import { createCloudBackup } from '../../src/main/cloud-backup/service.js';
import { reviewBranch, reviewLine } from '../../herramientas/respaldo/revision.js';

const identity = { protect: (text) => Buffer.from(text), unprotect: (bytes) => bytes.toString() };

// Corre un script de Moises contra la nube de mentira. onOutput recibe la salida a medida que llega.
function run(script, args, { drive, onOutput = () => {} }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join('herramientas', 'respaldo', script), ...args], {
      env: { ...process.env, VETCASTRO_NUBE_PRUEBA: drive.url, VETCASTRO_FRASE: 'frase de prueba del respaldo' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      onOutput(stdout);
    });
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('conectar, revisar, descargar y restaurar: el recorrido de Moises para recuperar una sucursal', async (t) => {
  const dir = tempDir(t);
  const c = await fileShop(t, dir);
  const drive = await startFakeDrive(t);
  const service = createCloudBackup({
    db: c.db,
    queueDir: path.join(dir, 'cola'),
    accounts: createAccountStore({ dir: path.join(dir, 'cuenta'), ...identity }),
    logError: () => {},
    endpoints: drive.endpoints,
    openExternal: (url) => drive.consent(url),
    sleep: async () => {},
  });
  t.after(() => service.stop());
  await service.connect({ clientId: 'cliente', clientSecret: 'secreto', publicKeyPem: testKeys().publicKeyPem });
  await service.tick();
  busyDay(c);
  service.requestPackage();
  await service.tick();

  const accountFile = path.join(dir, 'cuenta-moises.json');
  let consented = false;
  const connected = await run('conectar.js', ['--cliente', 'cliente', '--secreto', 'secreto', '--salida', accountFile], {
    drive,
    onOutput: (out) => {
      const url = /(http\S+\/auth\?\S+)/.exec(out)?.[1];
      if (url && !consented) {
        consented = true;
        drive.consent(url);
      }
    },
  });
  assert.equal(connected.status, 0, connected.stderr);
  assert.equal(JSON.parse(fs.readFileSync(accountFile, 'utf8')).refreshToken, 'permiso-1');

  const reviewed = await run('revisar.js', ['--cuenta', accountFile], { drive });
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.match(reviewed.stdout, /^Principal [0-9a-f]{8} \| último archivo paquete-000002\.vcr .*\| última copia base base-000001\.vcr/m);

  const downloads = path.join(dir, 'descarga');
  const downloaded = await run('descargar.js', ['--cuenta', accountFile, '--sucursal', 'Principal', '--carpeta', downloads], { drive });
  assert.equal(downloaded.status, 0, downloaded.stderr);
  assert.deepEqual(fs.readdirSync(downloads).sort(), ['base-000001.vcr', 'paquete-000002.vcr']);

  const keyFile = path.join(dir, 'clave-privada.pem');
  fs.writeFileSync(keyFile, testKeys().privateKeyPem);
  const out = path.join(dir, 'restaurada.db');
  const restored = await run('restaurar.js', ['--carpeta', downloads, '--clave', keyFile, '--salida', out], { drive });
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(businessRows(out), businessRows(c.file));

  const missing = await run('descargar.js', ['--cuenta', accountFile, '--sucursal', 'Otra', '--carpeta', downloads], { drive });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No hay ninguna carpeta "Otra"/);
  // Los fallos dicen qué pasó y qué hacer, sin códigos técnicos.
  const noAccount = await run('revisar.js', ['--cuenta', path.join(dir, 'no-existe.json')], { drive });
  assert.equal(noAccount.status, 1);
  assert.match(noAccount.stderr, /^No se pudo terminar: no existe .*no-existe\.json\. Crear el permiso con conectar\.js/);
  const notAccount = path.join(dir, 'otra-cosa.json');
  fs.writeFileSync(notAccount, '{"a": 1}');
  assert.match((await run('revisar.js', ['--cuenta', notAccount], { drive })).stderr, /no es un permiso creado con conectar\.js/);
  drive.down = true;
  const offline = await run('revisar.js', ['--cuenta', accountFile], { drive });
  drive.down = false;
  assert.equal(offline.status, 1);
  assert.match(offline.stderr, /^No se pudo terminar: no hay conexión con Google Drive\. Revisar el internet/);
  assert.doesNotMatch(offline.stderr, /UND_ERR|ECONNRESET|fetch failed/);
  drive.revoked = true;
  const revoked = await run('descargar.js', ['--cuenta', accountFile, '--sucursal', 'Principal', '--carpeta', downloads], { drive });
  drive.revoked = false;
  assert.match(revoked.stderr, /Google ya no acepta el permiso del archivo de la cuenta/);

  const inside = await run('conectar.js', ['--cliente', 'c', '--secreto', 's', '--salida', 'cuenta-moises.json'], { drive });
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /dentro del repositorio/);
});

const file = (name, createdTime) => ({ name, createdTime, size: '10', md5Checksum: 'x' });

test('la revisión marca la sucursal con más de 2 días sin subir y los números que faltan después de la última copia base', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const files = [
    file('base-000001.vcr', '2026-11-01T10:00:00Z'),
    file('paquete-000002.vcr', '2026-11-02T10:00:00Z'),
    file('base-000040.vcr', '2026-12-01T10:00:00Z'),
    file('paquete-000041.vcr', '2026-12-02T10:00:00Z'),
    file('paquete-000043-a1b2c3.vcr', '2026-12-09T10:00:00Z'),
    { name: 'otra cosa.txt', createdTime: '2026-12-10T10:00:00Z' },
  ];
  const review = reviewBranch(files, now);
  assert.equal(review.stale, false);
  assert.equal(review.lastBase.name, 'base-000040.vcr');
  assert.equal(review.lastUpload.name, 'paquete-000043-a1b2c3.vcr');
  // 3 a 39 no son huecos: la copia base 40 ya los trae.
  assert.deepEqual(review.gaps, [42]);
  assert.match(reviewLine('Principal', review), /^Principal \| .* \| faltan 42$/);

  const stale = reviewBranch(files, new Date('2026-12-11T10:00:01Z'));
  assert.equal(stale.stale, true);
  assert.match(reviewLine('Principal', stale), /^REVISAR Principal/);
  // La base 1 no se restaura entera (faltan 3 a 39), pero la 40 sí: se dice aparte y no marca la sucursal.
  assert.deepEqual(review.previousGaps.length, 37);
  assert.match(
    reviewLine('Principal', review),
    /la copia base anterior base-000001\.vcr no se restaura entera: faltan 3 a 39 \| faltan 42$/,
  );
  assert.deepEqual(reviewBranch([], now), {
    lastUpload: null,
    lastBase: null,
    previousBase: null,
    gaps: [],
    previousGaps: [],
    stale: true,
    count: 0,
  });
  assert.match(reviewLine('Nueva', reviewBranch([], now)), /nunca subió nada \| sin copia base/);
});
