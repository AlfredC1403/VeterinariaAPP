import crypto from 'node:crypto';
import fs from 'node:fs';
import { CloudError } from './drive.js';
import { fileDigest } from './envelope.js';

// La API reanudable pide bloques múltiplos de 256 KiB.
export const CHUNK_BYTES = 256 * 1024;

const defaultSleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Subida detenida'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Subida detenida'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

async function readChunk(file, offset, length) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

// Sube un archivo de la cola y solo lo da por subido cuando la nube confirma su tamaño y su MD5.
// Lo que ya está en la nube no se toca: si existe un archivo con el mismo nombre y otro contenido, este sube con otro nombre.
// La sesión de subida se guarda en disco: tras un corte de red o un apagado, sigue desde lo que la nube confirmó.
export async function uploadItem(args) {
  const {
    drive,
    queue,
    item,
    folderId,
    bytesPerSecond,
    sleep = defaultSleep,
    now = () => Date.now(),
    signal = null,
    restarted = false,
  } = args;
  const file = queue.file(item.name);
  const digest = await fileDigest(file);
  let state = queue.readUpload(item.name);
  if (state && (state.md5 !== digest.md5 || state.folderId !== folderId)) state = null;

  if (!state) {
    const existing = await drive.findFile(folderId, item.name);
    if (existing && existing.md5Checksum === digest.md5 && Number(existing.size) === digest.size) return existing;
    const remoteName = existing ? item.name.replace(/\.vcr$/, `-${crypto.randomBytes(3).toString('hex')}.vcr`) : item.name;
    state = {
      folderId,
      remoteName,
      md5: digest.md5,
      size: digest.size,
      session: await drive.startUpload(folderId, remoteName, digest.size),
    };
    queue.writeUpload(item.name, state);
  }

  let result;
  try {
    result = await drive.uploadStatus(state.session, digest.size);
  } catch (error) {
    if (error.kind !== 'session-expired' || restarted) throw error;
    queue.clearUpload(item.name);
    return uploadItem({ ...args, restarted: true });
  }

  const started = now();
  let sent = 0;
  while (!result.file) {
    const chunk = await readChunk(file, result.offset, Math.min(CHUNK_BYTES, digest.size - result.offset));
    result = await drive.uploadChunk(state.session, chunk, result.offset, digest.size);
    sent += chunk.length;
    // Límite de velocidad: también espera después del último bloque, para que el promedio no pase de bytesPerSecond.
    const wait = (sent / bytesPerSecond) * 1000 - (now() - started);
    if (wait > 0) await sleep(wait, signal);
  }

  const uploaded = await drive.getFile(result.file.id);
  if (uploaded.md5Checksum !== digest.md5 || Number(uploaded.size) !== digest.size) {
    // Llegó dañado: es el archivo que se acaba de subir, nada que ya estuviera en la nube.
    await drive.trash(uploaded.id);
    queue.clearUpload(item.name);
    throw new CloudError('unexpected', `${state.remoteName} llegó con otro tamaño o MD5 y se vuelve a subir`);
  }
  queue.clearUpload(item.name);
  return uploaded;
}

export { defaultSleep as sleep };
