import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPair, loadPrivateKey, MAGIC, openFile, readHeader, sealFile, TAG_BYTES } from '../../src/main/cloud-backup/envelope.js';
import { PASSPHRASE, tempDir, testKeys } from './cloud-helpers.js';
import { securityShop } from './security-fixture.js';

const META = { kind: 'base', seq: 7, installId: 'instalacion-prueba', createdAt: '2026-11-15T15:00:00.000Z', schemaVersion: 14 };

// Archivo del respaldo con la base de una sucursal con clientes, productos y ventas.
async function sealedShop(t) {
  const c = await securityShop(t);
  const source = c.db.serialize();
  const dir = tempDir('vetcastro-cifrado-');
  const file = path.join(dir, 'base-000007.vcr');
  await sealFile({ source, file, meta: META, publicKeyPem: testKeys().publicKeyPem });
  return { source, file, dir };
}

async function assertNotOpened(file, dir, privateKey, pattern) {
  const outFile = path.join(dir, `abierto-${crypto.randomUUID()}.db`);
  await assert.rejects(openFile({ file, outFile, privateKey }), pattern);
  assert.equal(fs.existsSync(outFile), false);
  assert.equal(fs.existsSync(`${outFile}.tmp`), false);
}

test('el archivo del respaldo no deja ver los datos y solo se abre con la clave privada de Moises', async (t) => {
  const { source, file, dir } = await sealedShop(t);
  const sealed = fs.readFileSync(file);
  for (const text of ['SQLite format 3', 'Juan Pérez', 'Meloxicam', 'scrypt$']) {
    assert.ok(source.includes(text), `la base de prueba no tiene ${text}`);
    assert.equal(sealed.includes(text), false, `${text} se ve sin descifrar`);
  }
  // El encabezado en claro solo lleva datos técnicos del archivo, nada del negocio.
  const { header } = await readHeader(file);
  assert.deepEqual(Object.keys(header).sort(), [...Object.keys(META), 'format', 'iv', 'wrappedKey'].sort());

  const outFile = path.join(dir, 'abierto.db');
  await openFile({ file, outFile, privateKey: testKeys().privateKey });
  assert.ok(fs.readFileSync(outFile).equals(source));
});

test('la clave privada está cifrada con la frase: sin ella o con otra frase no se carga', () => {
  const { privateKeyPem } = testKeys();
  assert.match(privateKeyPem, /BEGIN ENCRYPTED PRIVATE KEY/);
  assert.throws(() => loadPrivateKey(privateKeyPem, ''));
  assert.throws(() => loadPrivateKey(privateKeyPem, `${PASSPHRASE}x`));
  assert.throws(() => crypto.createPrivateKey(privateKeyPem));
  assert.throws(() => generateKeyPair('corta'), /al menos 12/);
});

test('con otra clave privada, o con la pública, el archivo no se abre', async (t) => {
  const { file, dir } = await sealedShop(t);
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 }).privateKey;
  await assertNotOpened(file, dir, other, /no se abre con esta clave privada/);
  await assertNotOpened(file, dir, crypto.createPublicKey(testKeys().publicKeyPem), /no se abre con esta clave privada/);
});

test('un byte cambiado en cualquier parte del archivo, o el archivo cortado, hace que no se abra', async (t) => {
  const { file, dir } = await sealedShop(t);
  const original = fs.readFileSync(file);
  const { json, bodyStart } = await readHeader(file);
  const privateKey = testKeys().privateKey;
  const tampered = (change) => {
    const bytes = Buffer.from(original);
    change(bytes);
    const copy = path.join(dir, `alterado-${crypto.randomUUID()}.vcr`);
    fs.writeFileSync(copy, bytes);
    return copy;
  };
  const flip = (offset) => tampered((b) => (b[offset] ^= 0x01));
  // Partes del archivo según el formato: MAGIC, largo del encabezado, encabezado JSON, contenido y etiqueta GCM.
  const headerStart = bodyStart - json.length;
  const tagStart = original.length - TAG_BYTES;
  assert.ok(original.subarray(0, MAGIC.length).equals(MAGIC));
  assert.equal(original.readUInt32BE(MAGIC.length), json.length);
  // El número de copia del encabezado (7 a 8): el JSON sigue válido, pero va autenticado con el contenido.
  const seqAt = headerStart + json.indexOf('"seq":7') + '"seq":'.length;
  const cases = {
    'número de copia en el encabezado': tampered((b) => (b[seqAt] = '8'.charCodeAt(0))),
    'primer byte del contenido': flip(bodyStart),
    'byte del medio': flip(Math.floor((bodyStart + tagStart) / 2)),
    'último byte del contenido': flip(tagStart - 1),
    'primer byte de la etiqueta': flip(tagStart),
    'último byte de la etiqueta': flip(original.length - 1),
  };
  for (const copy of Object.values(cases)) await assertNotOpened(copy, dir, privateKey, /está dañado|no se abre con esta clave/);
  const wrapped = Buffer.from(JSON.parse(json).wrappedKey, 'base64');
  wrapped[0] ^= 0x01;
  const header = Buffer.from(JSON.stringify({ ...JSON.parse(json), wrappedKey: wrapped.toString('base64') }));
  const length = Buffer.alloc(headerStart - MAGIC.length);
  length.writeUInt32BE(header.length);
  const badKey = path.join(dir, 'clave-alterada.vcr');
  fs.writeFileSync(badKey, Buffer.concat([MAGIC, length, header, original.subarray(bodyStart)]));
  await assertNotOpened(badKey, dir, privateKey, /no se abre con esta clave privada/);

  const cut = path.join(dir, 'cortado.vcr');
  fs.writeFileSync(cut, original.subarray(0, tagStart - TAG_BYTES));
  await assertNotOpened(cut, dir, privateKey, /está dañado|incompleto/);
});
