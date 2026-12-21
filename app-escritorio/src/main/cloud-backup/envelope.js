import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import zlib from 'node:zlib';
import path from 'node:path';
import { fsyncPath, renameWithRetry } from '../backup.js';

// Formato de cada archivo que sube el respaldo: MAGIC, largo del encabezado (uint32), encabezado JSON en claro,
// contenido comprimido y cifrado con AES-256-GCM, y la etiqueta GCM de 16 bytes al final.
// El encabezado va autenticado como AAD: no se puede cambiar sin que falle el descifrado.
export const MAGIC = Buffer.from('VCR1');
export const TAG_BYTES = 16;
const MAX_HEADER_BYTES = 64 * 1024;
const FORMAT = 1;

// Clave por archivo, envuelta con la clave pública de Moises: la computadora cifra pero no puede descifrar.
function wrapKey(key, publicKeyPem) {
  return crypto.publicEncrypt({ key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
}

function unwrapKey(wrapped, privateKey) {
  return crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, wrapped);
}

export function checkPublicKey(publicKeyPem) {
  const key = crypto.createPublicKey(String(publicKeyPem).trim());
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 3072) {
    throw new Error('La clave pública tiene que ser RSA de al menos 3072 bits');
  }
  return key.export({ type: 'spki', format: 'pem' });
}

// Par de claves para Moises. La privada sale cifrada con su frase y nunca entra al repositorio (RD-37).
export function generateKeyPair(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 12)
    throw new Error('La frase de la clave privada necesita al menos 12 caracteres');
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 4096,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
  });
}

export function loadPrivateKey(pem, passphrase) {
  return crypto.createPrivateKey({ key: pem, format: 'pem', passphrase });
}

function headerBytes(meta, publicKeyPem, key, iv) {
  const header = { ...meta, format: FORMAT, iv: iv.toString('base64'), wrappedKey: wrapKey(key, publicKeyPem).toString('base64') };
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  return { json, prefix: Buffer.concat([MAGIC, length, json]) };
}

// Comprime y cifra source (un Buffer o la ruta de un archivo) en file. Escribe primero en un temporal y lo renombra
// cuando ya está completo y en disco: un corte de luz no deja en la cola un archivo a medias.
export async function sealFile({ source, file, meta, publicKeyPem }) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const { json, prefix } = headerBytes(meta, publicKeyPem, key, iv);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(json);
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  const input = Buffer.isBuffer(source) ? Readable.from([source]) : fs.createReadStream(source);
  try {
    await fs.promises.writeFile(temp, prefix);
    await pipeline(input, zlib.createGzip({ level: 6 }), cipher, fs.createWriteStream(temp, { flags: 'a' }));
    await fs.promises.appendFile(temp, cipher.getAuthTag());
    fsyncPath(temp, 'r+');
    await renameWithRetry(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw error;
  }
  // Windows no permite fsync de una carpeta.
  if (process.platform !== 'win32') fsyncPath(path.dirname(file), 'r');
}

export async function readHeader(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const start = Buffer.alloc(8);
    const first = await handle.read(start, 0, 8, 0);
    if (first.bytesRead < 8 || !start.subarray(0, 4).equals(MAGIC)) throw new Error(`${file} no es un archivo del respaldo`);
    const length = start.readUInt32BE(4);
    if (length > MAX_HEADER_BYTES) throw new Error(`${file} tiene un encabezado dañado`);
    const json = Buffer.alloc(length);
    const read = await handle.read(json, 0, length, 8);
    if (read.bytesRead < length) throw new Error(`${file} está incompleto`);
    let header;
    try {
      header = JSON.parse(json.toString('utf8'));
    } catch {
      throw new Error(`${file} tiene un encabezado dañado`);
    }
    return { header, json, bodyStart: 8 + length };
  } finally {
    await handle.close();
  }
}

// Descifra file y escribe el contenido sin comprimir en outFile. Si la etiqueta no coincide (archivo dañado o cambiado),
// falla y no deja outFile.
export async function openFile({ file, outFile, privateKey }) {
  const { header, json, bodyStart } = await readHeader(file);
  if (header.format !== FORMAT) throw new Error(`Formato ${header.format} desconocido en ${file}`);
  const size = (await fs.promises.stat(file)).size;
  if (size < bodyStart + TAG_BYTES) throw new Error(`${file} está incompleto`);
  const tag = Buffer.alloc(TAG_BYTES);
  const handle = await fs.promises.open(file, 'r');
  try {
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally {
    await handle.close();
  }
  let key;
  try {
    key = unwrapKey(Buffer.from(header.wrappedKey, 'base64'), privateKey);
  } catch {
    throw new Error(`${path.basename(file)} no se abre con esta clave privada: es de otra clave o está dañado`);
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
  decipher.setAAD(json);
  decipher.setAuthTag(tag);
  const temp = `${outFile}.tmp`;
  try {
    await pipeline(
      fs.createReadStream(file, { start: bodyStart, end: size - TAG_BYTES - 1 }),
      decipher,
      zlib.createGunzip(),
      fs.createWriteStream(temp),
    );
    await fs.promises.rename(temp, outFile);
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw new Error(`${path.basename(file)} está dañado o incompleto (${error.message})`, { cause: error });
  }
  return header;
}

// MD5 y tamaño del archivo tal como se sube: la nube devuelve los dos y así se confirma que llegó completo.
export async function fileDigest(file) {
  const hash = crypto.createHash('md5');
  let size = 0;
  await pipeline(
    fs.createReadStream(file),
    new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        size += chunk.length;
        done();
      },
    }),
  );
  return { md5: hash.digest('hex'), size };
}
