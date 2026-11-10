import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';

const SHELL_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg', '.ico']);
export const SERVICE_WORKER_FILE = 'sw.js';

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)])),
  );
  return nested.flat();
}

// Archivos que el service worker guarda para abrir la app sin conexión. La versión es
// un hash del contenido: cualquier cambio publicado instala una caché nueva y borra la anterior.
export async function shellManifest(publicDir) {
  const files = (await listFiles(publicDir))
    .map((file) => relative(publicDir, file).split(sep).join('/'))
    .filter((path) => SHELL_EXTENSIONS.has(extname(path)) && path !== SERVICE_WORKER_FILE)
    .sort();
  const hash = createHash('sha256');
  for (const path of files) {
    hash.update(path);
    hash.update(await readFile(join(publicDir, path)));
  }
  return { version: hash.digest('hex').slice(0, 16), files: files.map((path) => `/${path}`) };
}

export async function serviceWorkerSource(publicDir) {
  const [template, manifest] = await Promise.all([readFile(join(publicDir, SERVICE_WORKER_FILE), 'utf8'), shellManifest(publicDir)]);
  return template
    .replace("'__SHELL_VERSION__'", JSON.stringify(manifest.version))
    .replace("['__SHELL_FILES__']", JSON.stringify(manifest.files));
}
