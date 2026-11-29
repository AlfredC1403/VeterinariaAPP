import fs from 'node:fs';
import path from 'node:path';
import { authorize } from '../../src/main/cloud-backup/oauth.js';
import { endpointsFromEnv } from './cuenta.js';
import { main, options, outsideRepo } from './cli.js';

const USAGE = `Uso: node herramientas/respaldo/conectar.js --cliente <ID del cliente> --secreto <secreto del cliente> --salida <cuenta-moises.json>

Pide el permiso de la cuenta de Google en el navegador y guarda el JSON que usan revisar.js y descargar.js.
La salida va fuera del repositorio.`;

const args = options({ cliente: true, secreto: true, salida: true }, USAGE);

await main(async () => {
  const out = path.resolve(args.salida);
  if (!outsideRepo(out)) {
    console.error('La salida está dentro del repositorio. Elegir una carpeta fuera de él: el permiso nunca se sube.');
    process.exit(1);
  }
  const refreshToken = await authorize({
    clientId: args.cliente,
    clientSecret: args.secreto,
    endpoints: endpointsFromEnv(),
    openExternal: async (url) => {
      console.log(`Abrir esta dirección en el navegador y aceptar el permiso:\n\n${url}\n`);
    },
  });
  fs.writeFileSync(out, JSON.stringify({ clientId: args.cliente, clientSecret: args.secreto, refreshToken }, null, 2), { mode: 0o600 });
  console.log(`Listo: ${out}.`);
});
