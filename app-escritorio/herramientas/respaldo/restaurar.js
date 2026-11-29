import fs from 'node:fs';
import path from 'node:path';
import { loadPrivateKey } from '../../src/main/cloud-backup/envelope.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { askPassphrase, options } from './comun.js';

const USAGE = `Uso: node herramientas/respaldo/restaurar.js --carpeta <archivos .vcr descargados> --clave <clave-privada.pem> --salida <veterinaria.db> [--base <número>]

Toma la copia base más nueva (o la de --base), le aplica sus paquetes en orden y compara filas y totales.
Ver docs/respaldo-nube.md.`;

const args = options({ carpeta: true, clave: true, salida: true, base: false }, USAGE);
const out = path.resolve(args.salida);
if (fs.existsSync(out)) {
  console.error(`Ya existe ${out}. Elegir otra salida: la restauración no reemplaza una base.`);
  process.exit(1);
}
const dir = path.resolve(args.carpeta);
const files = fs
  .readdirSync(dir)
  .filter((name) => name.endsWith('.vcr'))
  .map((name) => path.join(dir, name));
const privateKey = loadPrivateKey(fs.readFileSync(path.resolve(args.clave), 'utf8'), await askPassphrase());
const result = await restore({
  files,
  privateKey,
  outFile: out,
  workDir: `${out}.trabajo`,
  baseSeq: args.base ? Number(args.base) : null,
});
fs.rmSync(`${out}.trabajo`, { recursive: true, force: true });
console.log(`Copia base ${result.base.seq} del ${result.base.createdAt} más ${result.packages.length} paquetes.`);
if (result.packages.length) console.log(`Último paquete: ${result.packages.at(-1).seq}, del ${result.packages.at(-1).createdAt}.`);
for (const [table, check] of Object.entries(result.check)) console.log(`${table}: ${check.rows} filas`);
console.log(`Base restaurada y comprobada en ${out}.`);
