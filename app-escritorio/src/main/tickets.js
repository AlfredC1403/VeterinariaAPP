// Impresora y ticket de venta (plan, Fase 8). La venta nunca depende de la impresora: sin impresora no se intenta
// imprimir y, si la impresión falla, la venta ya está guardada y se puede reimprimir.
import { UserError } from './errors.js';
import { recordAudit } from './audit.js';
import { getSale } from './sales.js';
import { PRINTER_NAME_MAX, sampleSale, TEST_TICKET_TITLE, ticketLines, ticketWidthProblem } from '../renderer/js/shared/ticket.js';

export const NO_PRINTER = 'No hay impresora elegida para el ticket. Elegirla en Impresora, en el menú.';
export const PRINT_FAILED =
  'No se pudo imprimir el ticket. Revisar que la impresora esté encendida, conectada y con papel, y reimprimirlo.';
export const PRINTER_LIST_FAILED = 'No se pudo leer la lista de impresoras de Windows. Intentar de nuevo.';
export const NO_PRINTER_CODE = 'no_printer';

export const printerMissing = (name) =>
  `Windows ya no tiene la impresora "${name}". Revisar que esté conectada y encendida, o elegir otra en Impresora.`;
export const printerNotInstalled = (name) => `Windows no tiene una impresora llamada "${name}". Elegir una de la lista.`;

// Impresora de la configuración y ancho del papel.
export function getPrinterSettings(db) {
  const row = db.prepare('SELECT printer_name, ticket_width_mm, branch_name FROM branch_settings WHERE id = 1').get();
  return { printerName: row.printer_name, ticketWidthMm: row.ticket_width_mm, branchName: row.branch_name };
}

async function installedPrinters(printer, logError) {
  try {
    return await printer.list();
  } catch (error) {
    logError({ source: 'main', screen: 'impresora', error });
    throw new UserError(PRINTER_LIST_FAILED);
  }
}

// Impresoras instaladas en Windows, por nombre.
export async function listPrinters({ printer, logError }) {
  const printers = await installedPrinters(printer, logError);
  return { printers: printers.map((p) => ({ name: p.name, isDefault: Boolean(p.isDefault) })) };
}

function checkPrinterArgs(args) {
  const raw = args.printerName;
  if (raw !== null && typeof raw !== 'string') throw new UserError('Elegir una impresora de la lista.', { field: 'printerName' });
  const printerName = raw === null ? null : raw.trim();
  if (printerName === '') throw new UserError('Elegir una impresora de la lista.', { field: 'printerName' });
  if (printerName !== null && printerName.length > PRINTER_NAME_MAX) {
    throw new UserError(`El nombre de la impresora admite hasta ${PRINTER_NAME_MAX} caracteres.`, { field: 'printerName' });
  }
  const problem = ticketWidthProblem(args.ticketWidthMm);
  if (problem) throw new UserError(problem, { field: 'ticketWidthMm' });
  return { printerName, ticketWidthMm: args.ticketWidthMm };
}

// Guarda la impresora (o ninguna, con null) y el ancho del papel. Una impresora nueva tiene que estar instalada en
// Windows; la ya guardada no, para poder cambiar solo el ancho aunque esté desconectada. Si nada cambió no escribe ni
// deja fila en la auditoría.
export async function updatePrinterSettings(db, actor, args = {}, { printer, logError, now = () => new Date(), recheck = () => {} }) {
  const next = checkPrinterArgs(args);
  if (next.printerName !== null && next.printerName !== getPrinterSettings(db).printerName) {
    const printers = await installedPrinters(printer, logError);
    if (!printers.some((p) => p.name === next.printerName)) {
      throw new UserError(printerNotInstalled(next.printerName), { field: 'printerName' });
    }
  }
  // La lista de Windows tarda: se vuelve a revisar la sesión antes de guardar.
  recheck();
  return db.transaction(() => {
    const current = getPrinterSettings(db);
    const changed = ['printerName', 'ticketWidthMm'].filter((key) => next[key] !== current[key]);
    if (changed.length === 0) return current;
    const at = now();
    db.prepare(
      'UPDATE branch_settings SET printer_name = ?, ticket_width_mm = ?, updated_at = ?, change_count = change_count + 1 WHERE id = 1',
    ).run(next.printerName, next.ticketWidthMm, at.toISOString());
    recordAudit(db, {
      actor,
      action: 'settings_updated',
      entity: 'branch_settings',
      before: Object.fromEntries(changed.map((key) => [key, current[key]])),
      after: Object.fromEntries(changed.map((key) => [key, next[key]])),
      at,
    });
    return getPrinterSettings(db);
  })();
}

async function send({ printer, logError }, settings, lines) {
  const printers = await installedPrinters(printer, logError);
  if (!printers.some((p) => p.name === settings.printerName)) throw new UserError(printerMissing(settings.printerName));
  try {
    await printer.print({ printerName: settings.printerName, widthMm: settings.ticketWidthMm, lines });
  } catch (error) {
    // El motivo técnico va al log; la persona ve qué revisar (RD-22).
    logError({ source: 'main', screen: 'ticket', error });
    throw new UserError(PRINT_FAILED);
  }
}

// Imprime el ticket de una venta. Con whenConfigured (al terminar de cobrar), sin impresora no hace nada; en una
// reimpresión pedida a mano, sin impresora avisa.
export async function printSaleTicket(db, args = {}, { printer, logError, now = () => new Date() }) {
  const sale = getSale(db, { id: args.saleId });
  const settings = getPrinterSettings(db);
  if (settings.printerName === null) {
    if (args.whenConfigured === true) return { printed: false };
    throw new UserError(NO_PRINTER, { code: NO_PRINTER_CODE });
  }
  const lines = ticketLines(sale, {
    branchName: settings.branchName,
    widthMm: settings.ticketWidthMm,
    reprintedAt: args.reprint === true ? now() : null,
  });
  await send({ printer, logError }, settings, lines);
  return { printed: true };
}

// Ticket con una venta de ejemplo, para probar la impresora y el ancho del papel.
export async function printTestTicket(db, actor, { printer, logError, now = () => new Date() }) {
  const settings = getPrinterSettings(db);
  if (settings.printerName === null) throw new UserError(NO_PRINTER, { code: NO_PRINTER_CODE });
  const lines = ticketLines(sampleSale({ userName: actor.fullName ?? actor.username, now: now() }), {
    branchName: settings.branchName,
    widthMm: settings.ticketWidthMm,
    title: TEST_TICKET_TITLE,
  });
  await send({ printer, logError }, settings, lines);
  return { printed: true };
}
