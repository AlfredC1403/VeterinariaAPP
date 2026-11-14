import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Los diseños propuestos para la app final se arman en docs/bocetos (npm run build) y se leen de ahí: la web temporal
// solo los muestra al administrador, no tiene una copia propia.
export const BOCETOS_DIR = fileURLToPath(new URL('../../../docs/bocetos/', import.meta.url));

async function readManifest(dir) {
  return JSON.parse(await readFile(join(dir, 'src/designs/designs.json'), 'utf8'));
}

const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

// Solo los diseños que ya tienen su archivo generado.
export async function listDesigns(dir = BOCETOS_DIR) {
  const designs = await readManifest(dir);
  const ready = await Promise.all(designs.map((d) => exists(join(dir, 'designs', d.file))));
  return designs.filter((_, i) => ready[i]).map(({ id, name, description }) => ({ id, name, description }));
}

// Devuelve null si el diseño no existe o si todavía no se generó su archivo.
export async function readDesign(id, dir = BOCETOS_DIR) {
  const design = (await readManifest(dir)).find((d) => d.id === id);
  if (!design) return null;
  try {
    return await readFile(join(dir, 'designs', design.file), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
