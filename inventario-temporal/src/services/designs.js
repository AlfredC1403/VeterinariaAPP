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

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

// Página corta para cuando el diseño se abre en otra pestaña y no se puede mostrar (sesión vencida, sin permiso, no
// existe). Usa los colores del sistema: va fuera de la app y sin sus estilos.
export function designErrorPage(message) {
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>No se pudo abrir el diseño · Veterinaria Castro</title>
    <style>
      :root { color-scheme: light dark; }
      body { max-width: 36rem; margin: 3rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; }
      h1 { font-size: 1.5rem; }
    </style>
  </head>
  <body>
    <h1>No se pudo abrir el diseño</h1>
    <p>${escapeHtml(message)}</p>
    <p>Volver a la <a href="/#/disenos">web de inventario</a> y abrir el diseño desde la sección Diseños.</p>
  </body>
</html>
`;
}
