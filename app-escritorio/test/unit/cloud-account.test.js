import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAccountStore, electronProtection } from '../../src/main/cloud-backup/account.js';
import { testCloud } from '../../src/main/cloud-backup/test-cloud.js';

const xor = (bytes) => Buffer.from(bytes).map((b) => b ^ 0x5a);

test('la cuenta se guarda cifrada y se lee igual; sin archivo no hay cuenta', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuenta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAccountStore({
    dir: path.join(dir, 'nueva'),
    protect: (text) => xor(Buffer.from(text)),
    unprotect: (b) => xor(b).toString(),
  });
  assert.equal(store.load(), null);
  assert.throws(() => store.update({ folderId: 'x' }), /No hay cuenta/);
  store.save({ clientId: 'c', refreshToken: 'permiso-secreto' });
  const raw = fs.readFileSync(path.join(dir, 'nueva', 'cuenta.bin'));
  assert.ok(!raw.toString().includes('permiso-secreto'));
  assert.deepEqual(store.update({ folderId: 'f1' }), { clientId: 'c', refreshToken: 'permiso-secreto', folderId: 'f1' });
  assert.deepEqual(store.load(), { clientId: 'c', refreshToken: 'permiso-secreto', folderId: 'f1' });
});

test('un error al leer la cuenta que no sea "no existe" no se oculta', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuenta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'cuenta.bin'));
  const store = createAccountStore({ dir, protect: Buffer.from, unprotect: String });
  assert.throws(
    () => store.load(),
    (error) => error.code === 'EISDIR' || error.code === 'EPERM',
  );
});

test('una cuenta que no se descifra o con el JSON dañado cuenta como sin cuenta, se anota una vez y se puede reemplazar', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuenta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reported = [];
  let broken = true;
  const store = createAccountStore({
    dir,
    protect: (text) => Buffer.from(text),
    unprotect: (bytes) => {
      if (broken) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      return bytes.toString();
    },
    onUnreadable: (error) => reported.push(error.message),
  });
  fs.writeFileSync(path.join(dir, 'cuenta.bin'), 'cifrado por otro usuario');
  assert.equal(store.load(), null);
  assert.equal(store.load(), null);
  assert.equal(reported.length, 1);
  assert.match(reported[0], /cuenta\.bin no se pudo leer y se trata como sin cuenta: Error while decrypting/);
  broken = false;
  fs.writeFileSync(path.join(dir, 'cuenta.bin'), '{"clientId": ');
  assert.equal(store.load(), null);
  assert.equal(reported.length, 1);
  store.save({ clientId: 'c', refreshToken: 'nuevo' });
  assert.deepEqual(store.load(), { clientId: 'c', refreshToken: 'nuevo' });
  // Después de guardar una buena, un daño nuevo se vuelve a anotar.
  fs.writeFileSync(path.join(dir, 'cuenta.bin'), 'dañado');
  assert.equal(store.load(), null);
  assert.equal(reported.length, 2);
});

test('sin cifrado del sistema, o con el texto plano de Linux, no hay protección', () => {
  const safe = (available, backend) => ({
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: backend === undefined ? undefined : () => backend,
    encryptString: (text) => xor(Buffer.from(text)),
    decryptString: (bytes) => xor(bytes).toString(),
  });
  assert.equal(electronProtection(safe(false)), null);
  assert.equal(electronProtection(safe(true, 'basic_text')), null);
  const windows = electronProtection(safe(true));
  assert.equal(windows.unprotect(windows.protect('hola')), 'hola');
  assert.ok(electronProtection(safe(true, 'gnome_libsecret')));
});

test('la nube de prueba solo se activa con una dirección local', () => {
  assert.equal(testCloud({}), null);
  assert.equal(testCloud({ VETCASTRO_NUBE_PRUEBA: '  ' }), null);
  assert.throws(() => testCloud({ VETCASTRO_NUBE_PRUEBA: 'https://www.googleapis.com' }), /127\.0\.0\.1/);
  const cloud = testCloud({ VETCASTRO_NUBE_PRUEBA: 'http://127.0.0.1:4567' });
  assert.equal(cloud.endpoints.tokenUrl, 'http://127.0.0.1:4567/token');
  assert.equal(cloud.endpoints.apiUrl, 'http://127.0.0.1:4567');
  assert.equal(cloud.protection.unprotect(cloud.protection.protect('{"a":1}')), '{"a":1}');
});
