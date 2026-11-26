// Impresión del ticket desde Vender y desde Ventas registradas. La venta ya está guardada: un fallo solo se avisa.
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { UNEXPECTED_MESSAGE } from '../shared/messages.js';

// Devuelve { printed, problem }: problem es el aviso para la persona si no se pudo imprimir.
export async function printTicket({ saleId, whenConfigured = false, reprint = false }) {
  try {
    const { printed } = await call('tickets.print', { saleId, whenConfigured, reprint });
    return { printed, problem: null };
  } catch (error) {
    if (!(error instanceof ApiError)) reportError(error);
    return { printed: false, problem: error instanceof ApiError ? error.message : UNEXPECTED_MESSAGE };
  }
}
