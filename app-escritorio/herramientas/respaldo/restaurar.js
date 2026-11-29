import fs from 'node:fs';
import path from 'node:path';
import { loadPrivateKey } from '../../src/main/cloud-backup/envelope.js';
import { restore } from '../../src/main/cloud-backup/restore.js';
import { askPassphrase, main, options } from './cli.js';

const USAGE = `Uso: node herramientas/respaldo/restaurar.js --carpeta <archivos .vcr descargados> --clave <clave-privada.pem> --salida <veterinaria.db> [--base <número>]

Toma la copia base más nueva (o la de --base), le aplica sus paquetes en orden y compara filas y totales.
Ver docs/respaldo-nube.md.`;

const args = options({ carpeta: true, clave: true, salida: true, base: false }, USAGE);

await main(async () => {
  const out = path.resolve(args.salida);
  if (fs.existsSync(out)) throw new Error(`ya existe ${out}. Elegir otra salida: la restauración no reemplaza una base`);
  if (args.base !== undefined && !/^\d+$/.test(args.base))
    throw new Error('--base lleva el número de la copia base, por ejemplo --base 12');
  const dir = path.resolve(args.carpeta);
  if (!fs.existsSync(dir)) throw new Error(`no existe la carpeta ${dir}`);
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.vcr'))
    .map((name) => path.join(dir, name));
  if (!files.length) throw new Error(`no hay archivos .vcr en ${dir}`);
  const keyFile = path.resolve(args.clave);
  if (!fs.existsSync(keyFile)) throw new Error(`no existe el archivo de la clave ${keyFile}`);
  let privateKey;
  try {
    privateKey = loadPrivateKey(fs.readFileSync(keyFile, 'utf8'), await askPassphrase());
  } catch {
    throw new Error('la frase no corresponde a la clave privada, o el archivo de la clave no es el correcto');
  }
  const workDir = `${out}.trabajo`;
  let result;
  try {
    result = await restore({ files, privateKey, outFile: out, workDir, baseSeq: args.base ? Number(args.base) : null });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  const count = result.packages.length;
  console.log(`Copia base ${result.base.seq} del ${result.base.createdAt} más ${count} ${count === 1 ? 'paquete' : 'paquetes'}.`);
  if (result.packages.length) console.log(`Último paquete: ${result.packages.at(-1).seq}, del ${result.packages.at(-1).createdAt}.`);
  for (const [table, check] of Object.entries(result.check)) console.log(`${table}: ${check.rows} filas`);
  console.log(
    result.compared
      ? `Base restaurada en ${out}. Filas y totales iguales a los del último paquete.`
      : `Base restaurada en ${out}. No había paquetes después de la copia base: solo se revisó que la base esté sana.`,
  );
  console.log('Revisar que la fecha del último archivo sea la esperada: si faltara el último paquete, no hay forma de notarlo.');
});
