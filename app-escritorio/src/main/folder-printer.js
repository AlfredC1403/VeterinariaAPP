import fs from 'node:fs';
import path from 'node:path';
import { plainLines } from '../renderer/js/shared/ticket.js';

export const TEST_PRINTER = 'Térmica de prueba';
export const OFF_PRINTER = 'Térmica apagada';
// Con este archivo en la carpeta, la térmica de prueba falla como si la hubieran desconectado.
export const DISCONNECTED_FILE = 'desconectada';

// VETCASTRO_TEST_PRINTERS da una carpeta: la app ve dos impresoras falsas y la de prueba deja cada ticket ahí como
// ticket-001.txt. La usan las pruebas de punta a punta, que no tienen impresora.
export function testPrintersDir(env = process.env) {
  const dir = env.VETCASTRO_TEST_PRINTERS?.trim();
  return dir ? path.resolve(dir) : null;
}

export function createFolderPrinter(dir) {
  return {
    async list() {
      return [{ name: TEST_PRINTER, isDefault: true }, { name: OFF_PRINTER }];
    },
    async print({ printerName, widthMm, rows }) {
      if (printerName === OFF_PRINTER) throw new Error('La impresora está apagada');
      if (fs.existsSync(path.join(dir, DISCONNECTED_FILE))) throw new Error('La impresora se desconectó');
      fs.mkdirSync(dir, { recursive: true });
      const count = fs.readdirSync(dir).filter((name) => name.startsWith('ticket-')).length;
      const file = path.join(dir, `ticket-${String(count + 1).padStart(3, '0')}.txt`);
      fs.writeFileSync(file, `${printerName}\n${widthMm} mm\n${plainLines(rows).join('\n')}\n`);
    },
  };
}
