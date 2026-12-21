import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createQueue, itemName, parseItemName } from '../../src/main/cloud-backup/queue.js';
import { checkPublicKey, fileDigest, generateKeyPair } from '../../src/main/cloud-backup/envelope.js';

function tempQueueDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-cola-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'cola');
}

test('los nombres llevan el tipo y el número con seis cifras', () => {
  assert.equal(itemName('paquete', 7), 'paquete-000007.vcr');
  assert.equal(itemName('base', 1234567), 'base-1234567.vcr');
  assert.deepEqual(parseItemName('base-000012.vcr'), { name: 'base-000012.vcr', kind: 'base', seq: 12 });
  assert.equal(parseItemName('paquete-000012.vcr.tmp'), null);
  assert.equal(parseItemName('otra-000012.vcr'), null);
});

test('la cola sigue igual al volver a abrirla, del más viejo al más nuevo y sin temporales', (t) => {
  const dir = tempQueueDir(t);
  const queue = createQueue(dir);
  for (const name of [itemName('paquete', 10), itemName('base', 2), itemName('paquete', 3)]) fs.writeFileSync(queue.file(name), 'x');
  fs.writeFileSync(queue.file(`${itemName('paquete', 11)}.tmp`), 'a medias');
  // Lo que deja un corte a mitad de db.backup en la copia base (test/integration/power-cut.test.js).
  const baseTemp = `${itemName('base', 12)}.0b6f3c1e-7d2a-4f1b-9c3e-5a8d2e4f6b7c.db.tmp`;
  for (const suffix of ['', '-journal', '-wal', '-shm']) fs.writeFileSync(queue.file(`${baseTemp}${suffix}`), 'a medias');
  queue.writeUpload(itemName('base', 2), { session: 'https://subida/1', offset: 262144 });

  // Como al encender la computadora: otra cola sobre la misma carpeta.
  const again = createQueue(dir);
  again.removeTemps();
  assert.deepEqual(
    again.list().map((item) => item.name),
    ['base-000002.vcr', 'paquete-000003.vcr', 'paquete-000010.vcr'],
  );
  assert.deepEqual(again.readUpload(itemName('base', 2)), { session: 'https://subida/1', offset: 262144 });
  assert.equal(again.readUpload(itemName('paquete', 3)), null);
  assert.equal(fs.existsSync(again.file(`${itemName('paquete', 11)}.tmp`)), false);
  assert.deepEqual(
    fs.readdirSync(dir).filter((name) => name.includes('.tmp')),
    [],
  );
});

test('quitar un archivo de la cola quita también su estado de subida', (t) => {
  const queue = createQueue(tempQueueDir(t));
  const name = itemName('paquete', 1);
  fs.writeFileSync(queue.file(name), 'x');
  queue.writeUpload(name, { offset: 0 });
  queue.clearUpload(name);
  assert.equal(queue.readUpload(name), null);
  queue.writeUpload(name, { offset: 0 });
  queue.remove(name);
  assert.deepEqual(fs.readdirSync(queue.dir), []);
});

test('una copia base nueva descarta lo anterior que seguía en la cola', (t) => {
  const queue = createQueue(tempQueueDir(t));
  for (const seq of [1, 2, 3, 5]) fs.writeFileSync(queue.file(itemName(seq === 1 ? 'base' : 'paquete', seq)), 'x');
  assert.equal(queue.discardBefore(5), 3);
  assert.deepEqual(
    queue.list().map((item) => item.seq),
    [5],
  );
});

test('el MD5 y el tamaño son los del archivo completo', async (t) => {
  const file = path.join(tempQueueDir(t), 'x.bin');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = crypto.randomBytes(300_000);
  fs.writeFileSync(file, bytes);
  assert.deepEqual(await fileDigest(file), { md5: crypto.createHash('md5').update(bytes).digest('hex'), size: 300_000 });
});

test('solo acepta una clave pública RSA de al menos 3072 bits, y una frase de al menos 12 caracteres', () => {
  const small = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  assert.throws(() => checkPublicKey(small.publicKey), /3072/);
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256', publicKeyEncoding: { type: 'spki', format: 'pem' } });
  assert.throws(() => checkPublicKey(ec.publicKey), /RSA/);
  assert.throws(() => checkPublicKey('no es una clave'));
  assert.throws(() => generateKeyPair('corta'), /12 caracteres/);
  const good = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  assert.match(checkPublicKey(`  ${good.publicKey}\n`), /^-----BEGIN PUBLIC KEY-----/);
});
