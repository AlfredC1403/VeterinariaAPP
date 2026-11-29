import { parseArgs } from 'node:util';
import readline from 'node:readline/promises';

// Opciones --nombre valor de los scripts de Moises. Falta una obligatoria: muestra el uso y sale.
export function options(spec, usage) {
  const { values } = parseArgs({ options: Object.fromEntries(Object.keys(spec).map((name) => [name, { type: 'string' }])) });
  const missing = Object.entries(spec)
    .filter(([name, required]) => required && !values[name])
    .map(([name]) => `--${name}`);
  if (missing.length) {
    console.error(`Falta ${missing.join(', ')}.\n\n${usage}`);
    process.exit(2);
  }
  return values;
}

// La frase de la clave privada se escribe en la consola; VETCASTRO_FRASE sirve para correrlo sin preguntar.
export async function askPassphrase(question = 'Frase de la clave privada: ') {
  if (process.env.VETCASTRO_FRASE) return process.env.VETCASTRO_FRASE;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}
