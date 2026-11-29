import path from 'node:path';

const DATABASE_FILE = 'veterinaria.db';

// VETCASTRO_DATA_DIR cambia la carpeta de datos. La usan las pruebas, y sirve para abrir una copia de la base aparte.
export function hasDataDirOverride(env = process.env) {
  return Boolean(env.VETCASTRO_DATA_DIR?.trim());
}

// Los datos van fuera de la carpeta del programa, para que actualizar o reinstalar nunca los toque.
export function resolveDataDir({ env = process.env, userDataDir }) {
  if (hasDataDirOverride(env)) return path.resolve(env.VETCASTRO_DATA_DIR.trim());
  if (!userDataDir) throw new Error('Falta la carpeta de datos del usuario');
  return path.join(userDataDir, 'datos');
}

export function databasePath(dataDir) {
  return path.join(dataDir, DATABASE_FILE);
}

// Las copias van junto a la carpeta de datos, no dentro: quien borre o reemplace la carpeta de datos no se lleva la copia.
// Con VETCASTRO_DATA_DIR la carpeta lleva el nombre de la de datos, para no tocar las copias de la base real.
export function backupDir(dataDir, env = process.env) {
  const name = hasDataDirOverride(env) ? `copias-${path.basename(dataDir)}` : 'copias';
  return path.join(path.dirname(dataDir), name);
}

// Cola y cuenta del respaldo externo, junto a las copias y por la misma razón.
export function cloudDir(dataDir, env = process.env) {
  const name = hasDataDirOverride(env) ? `respaldo-externo-${path.basename(dataDir)}` : 'respaldo-externo';
  return path.join(path.dirname(dataDir), name);
}
