// Tareas de administración desde la terminal del servidor.
//   node src/cli.js migrate
//   node src/cli.js create-superadmin <usuario> "<Nombre completo>"
//   node src/cli.js create-branch "<Nombre>"
//   node src/cli.js unblock-user <usuario>
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { ValidationError } from './domain/validation.js';
import { createBranch } from './services/catalog.js';
import { createInitialSuperadmin, unblockUser } from './services/users.js';

async function readPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (text) => {
    if (text.includes('Contraseña')) process.stdout.write(text);
  };
  const password = await rl.question('Contraseña (mínimo 8 caracteres): ');
  process.stdout.write('\n');
  rl.close();
  return password;
}

const [command, ...args] = process.argv.slice(2);
const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool);
  if (command === 'migrate') {
    console.log('Base de datos actualizada.');
  } else if (command === 'create-superadmin' && args.length === 2) {
    const id = await createInitialSuperadmin(pool, { username: args[0], fullName: args[1], password: await readPassword() });
    console.log(`Superadmin creado: ${args[0]} (${id})`);
  } else if (command === 'create-branch' && args.length === 1) {
    const branch = await createBranch(pool, { id: null }, { name: args[0] });
    console.log(`Sucursal creada: ${branch.name} (${branch.id})`);
  } else if (command === 'unblock-user' && args.length === 1) {
    const username = await unblockUser(pool, args[0]);
    console.log(`Usuario desbloqueado en todos los equipos: ${username}`);
  } else {
    if (command === 'create-admin') console.log('El comando create-admin ahora se llama create-superadmin.\n');
    console.log(
      'Uso:\n  node src/cli.js migrate\n  node src/cli.js create-superadmin <usuario> "<Nombre completo>"\n  node src/cli.js create-branch "<Nombre>"\n  node src/cli.js unblock-user <usuario>',
    );
    process.exitCode = 1;
  }
} catch (error) {
  if (error instanceof ValidationError) console.error(Object.values(error.fields).join('\n'));
  else if (error.code === '23505') console.error('Ya existe un registro con ese nombre.');
  else console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
