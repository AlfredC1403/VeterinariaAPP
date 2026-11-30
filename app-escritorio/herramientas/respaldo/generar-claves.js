import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPair } from '../../src/main/cloud-backup/envelope.js';
import { askPassphrase, main, options, outsideRepo } from './cli.js';

const USAGE = `Uso: node herramientas/respaldo/generar-claves.js --carpeta <carpeta fuera del repositorio>

Crea clave-publica.pem (se pega en cada sucursal) y clave-privada.pem (cifrada con la frase; solo para restaurar).`;

const { carpeta: folder } = options({ carpeta: true }, USAGE);
const dir = path.resolve(folder);
if (!outsideRepo(dir)) {
  console.error('La carpeta está dentro del repositorio. Elegir una carpeta fuera de él: la clave privada nunca se sube.');
  process.exit(1);
}
const privateFile = path.join(dir, 'clave-privada.pem');
if (fs.existsSync(privateFile)) {
  console.error(`Ya existe ${privateFile}. Sin esa clave no se abren los respaldos ya subidos: no se reemplaza.`);
  process.exit(1);
}
const passphrase = await askPassphrase('Frase nueva para la clave privada (al menos 12 caracteres): ');
if (passphrase.length < 12) {
  console.error('La frase necesita al menos 12 caracteres.');
  process.exit(1);
}
const again = process.env.VETCASTRO_FRASE ?? (await askPassphrase('Repetir la frase: '));
if (passphrase !== again) {
  console.error('Las dos frases no coinciden.');
  process.exit(1);
}
await main(async () => {
  const { publicKey, privateKey } = generateKeyPair(passphrase);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'clave-publica.pem'), publicKey);
  fs.writeFileSync(privateFile, privateKey, { mode: 0o600 });
  console.log(
    `Listo: ${path.join(dir, 'clave-publica.pem')} y ${privateFile}. Guardar la clave privada y la frase fuera de esta computadora.`,
  );
});
