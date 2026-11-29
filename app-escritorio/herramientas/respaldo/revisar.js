import { branchFolders, loadAccount } from './cuenta.js';
import { main, options } from './cli.js';
import { reviewBranch, reviewLine } from './revision.js';

const USAGE = `Uso: node herramientas/respaldo/revisar.js --cuenta <cuenta-moises.json>

Dice, por sucursal, el último archivo subido, la última copia base y si faltan números.
Marca con REVISAR la sucursal que lleva más de 2 días sin subir.`;

const args = options({ cuenta: true }, USAGE);

await main(async () => {
  const { drive, folders } = await branchFolders(loadAccount(args.cuenta));
  if (!folders.length) console.log('Todavía no hay carpetas de sucursales.');
  let flagged = 0;
  for (const folder of folders) {
    const review = reviewBranch(await drive.listFolder(folder.id));
    if (review.stale || review.gaps.length) flagged += 1;
    console.log(reviewLine(folder.name, review));
  }
  process.exitCode = flagged ? 1 : 0;
});
