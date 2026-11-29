import fs from 'node:fs';
import path from 'node:path';
import { createDrive } from '../../src/main/cloud-backup/drive.js';
import { ROOT_FOLDER } from '../../src/main/cloud-backup/service.js';

// El permiso de Moises para los scripts vive en un JSON fuera del repositorio (lo crea conectar.js).
export function loadAccount(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
}

// Las carpetas de las sucursales, dentro de la carpeta raíz del respaldo. endpoints solo lo cambian las pruebas.
export async function branchFolders(account) {
  const drive = createDrive({ account, endpoints: endpointsFromEnv() });
  const root = await drive.findFolder(ROOT_FOLDER);
  if (!root) return { drive, folders: [] };
  const folders = (await drive.listFolder(root.id)).filter((file) => file.mimeType === 'application/vnd.google-apps.folder');
  return { drive, folders: folders.sort((a, b) => a.name.localeCompare(b.name)) };
}

export function endpointsFromEnv(env = process.env) {
  if (!env.VETCASTRO_NUBE_PRUEBA) return undefined;
  const url = env.VETCASTRO_NUBE_PRUEBA;
  return { authUrl: `${url}/auth`, tokenUrl: `${url}/token`, apiUrl: url, scope: 'drive.file' };
}
