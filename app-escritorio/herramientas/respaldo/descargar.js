import fs from 'node:fs';
import path from 'node:path';
import { branchFolders, loadAccount } from './cuenta.js';
import { main, options } from './cli.js';
import { parseRemoteName } from '../../src/main/cloud-backup/cleanup.js';

const USAGE = `Uso: node herramientas/respaldo/descargar.js --cuenta <cuenta-moises.json> --sucursal <nombre de la carpeta> --carpeta <destino>

Baja todos los archivos de la carpeta de una sucursal, para restaurar con restaurar.js.`;

const args = options({ cuenta: true, sucursal: true, carpeta: true }, USAGE);

await main(async () => {
  const { drive, folders } = await branchFolders(loadAccount(args.cuenta));
  const matches = folders.filter((folder) => folder.name === args.sucursal || folder.name.startsWith(`${args.sucursal} `));
  if (matches.length !== 1) {
    console.error(
      matches.length
        ? `Hay ${matches.length} carpetas que empiezan así; usar el nombre completo.`
        : `No hay ninguna carpeta "${args.sucursal}".`,
    );
    console.error(`Carpetas: ${folders.map((folder) => folder.name).join(', ') || 'ninguna'}`);
    process.exit(1);
  }
  const out = path.resolve(args.carpeta);
  fs.mkdirSync(out, { recursive: true });
  const files = (await drive.listFolder(matches[0].id)).filter((file) => parseRemoteName(file.name));
  for (const file of files) await drive.download(file.id, path.join(out, file.name));
  console.log(`${files.length} archivos de ${matches[0].name} en ${out}.`);
});
