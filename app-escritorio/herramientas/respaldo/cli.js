import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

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

// La clave privada y el permiso de la cuenta nunca van dentro del repositorio (RD-37).
export function outsideRepo(target) {
  const relative = path.relative(REPO, path.resolve(target));
  return relative.startsWith('..') || path.isAbsolute(relative);
}

// Pregunta sin mostrar lo que se escribe. VETCASTRO_FRASE sirve para correrlo sin preguntar.
export function askPassphrase(question = 'Frase de la clave privada: ') {
  if (process.env.VETCASTRO_FRASE) return Promise.resolve(process.env.VETCASTRO_FRASE);
  return new Promise((resolve) => {
    process.stdout.write(question);
    const input = process.stdin;
    input.setRawMode?.(true);
    input.resume();
    let text = '';
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          input.setRawMode?.(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          resolve(text);
          return;
        }
        if (char === '\u0003') process.exit(130);
        if (char === '\u007f' || char === '\b') text = text.slice(0, -1);
        else text += char;
      }
    };
    input.on('data', onData);
  });
}

// Corre el script y muestra solo el mensaje del error, sin la traza. VETCASTRO_DETALLE=1 muestra la traza.
export async function main(run) {
  try {
    await run();
  } catch (error) {
    console.error(process.env.VETCASTRO_DETALLE ? error.stack : `No se pudo terminar: ${error.message}`);
    process.exit(1);
  }
}
