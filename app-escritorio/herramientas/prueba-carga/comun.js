// Lo que comparten generar.js y medir.js: leer las opciones, correr sin traza y llamar a la API de la app.
import { parseArgs } from 'node:util';
import { createSessions } from '../../src/main/auth/sessions.js';
import { createApi } from '../../src/main/api.js';
import { computeSale } from '../../src/renderer/js/shared/sales.js';

// Código de salida de un uso equivocado o de un error que impide terminar. medir.js usa el 1 para "no pasa".
export const FAILED = 2;

export class UsageError extends Error {}

// Opciones de la línea de comandos. integers lista las que tienen que ser enteros mayores que 0.
export function readOptions(options, integers = []) {
  let values;
  try {
    ({ values } = parseArgs({ options }));
  } catch {
    // Opción desconocida, sin valor o con un valor que empieza con guion.
    throw new UsageError('Hay una opción que no se reconoce o le falta el valor.');
  }
  for (const name of integers) {
    if (!/^\d+$/.test(values[name]) || Number(values[name]) === 0) {
      throw new UsageError(`--${name} tiene que ser un número entero mayor que 0.`);
    }
    values[name] = Number(values[name]);
  }
  return values;
}

// Muestra el mensaje sin la traza y sale con FAILED; VETCASTRO_DETALLE=1 muestra la traza.
export async function runTool(usage, run) {
  try {
    await run();
  } catch (error) {
    if (error instanceof UsageError) console.error(`${error.message}\n\n${usage}`);
    else console.error(process.env.VETCASTRO_DETALLE ? error.stack : `No se pudo terminar: ${error.message}`);
    process.exitCode = FAILED;
  }
}

// La API de la app sobre db, con el reloj now. call lanza el mensaje de la app si la operación no se hizo.
export function openApi(db, now) {
  const sessions = createSessions({ db, now, idleMinutes: 10 ** 9 });
  const api = createApi({ db, version: 'carga', logError: (entry) => console.error(entry), sessions, now });
  const call = (name, args) => {
    const response = api.call(name, args);
    if (!response.ok) throw new Error(`${name}: ${response.message}`);
    return response.value;
  };
  return { sessions, call };
}

// Total de una venta con las líneas como las recibe sales.create.
export function saleTotal(lines) {
  return computeSale(
    lines.map((l) => ({ priceCents: l.priceCents, qtyMilli: l.quantityMilli, discount: l.discount })),
    null,
  ).total;
}
