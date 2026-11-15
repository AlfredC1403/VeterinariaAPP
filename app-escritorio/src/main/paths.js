import path from 'node:path';

export const DATABASE_FILE = 'veterinaria.db';

// Los datos van fuera de la carpeta del programa, para que actualizar o reinstalar nunca los toque.
// VETCASTRO_DATA_DIR solo la usan las pruebas, para trabajar en una carpeta temporal.
export function resolveDataDir({ env = process.env, userDataDir }) {
  const override = env.VETCASTRO_DATA_DIR?.trim();
  if (override) return path.resolve(override);
  if (!userDataDir) throw new Error('Falta la carpeta de datos del usuario');
  return path.join(userDataDir, 'datos');
}

export function databasePath(dataDir) {
  return path.join(dataDir, DATABASE_FILE);
}
