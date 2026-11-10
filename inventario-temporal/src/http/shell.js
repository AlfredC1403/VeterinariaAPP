import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';

const SHELL_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg', '.ico', '.woff2']);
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

const built = new Map();

// Se arma de nuevo solo si cambió algún archivo (ruta, tamaño o fecha); así cada carga no relee y hashea public/.
export async function serviceWorkerSource(publicDir) {
  const files = await listFiles(publicDir);
  const stats = await Promise.all(files.map((file) => stat(file)));
  const fingerprint = files.map((file, i) => `${file}:${stats[i].size}:${stats[i].mtimeMs}`).join('|');
  const cached = built.get(publicDir);
  if (cached?.fingerprint === fingerprint) return cached.source;
  const [template, manifest] = await Promise.all([readFile(join(publicDir, SERVICE_WORKER_FILE), 'utf8'), shellManifest(publicDir)]);
  const source = template
    .replace("'__SHELL_VERSION__'", JSON.stringify(manifest.version))
    .replace("['__SHELL_FILES__']", JSON.stringify(manifest.files));
  built.set(publicDir, { fingerprint, source });
  return source;
}
