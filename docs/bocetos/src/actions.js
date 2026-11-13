// Lo que cambia datos en los bocetos: ventas, abonos, entradas, ajustes y caja. En la app esto vive en la capa de datos.
import { TODAY, cashWithdrawals, closings, creditPayments, items, sales, settings, users } from './data.js';
import { customerBalance, refundFor, saleCredit, store } from './store.js';

function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const stamp = () => `${TODAY} ${nowTime()}`;
export const currentUser = () => users[store.role];

export const CASH_CLOSED = 'La caja de hoy ya se cerró. Solo el administrador la puede reabrir.';
export const VOID_WITH_RETURNS =
  'Esta venta ya tiene una devolución y no se puede anular. Para deshacer el resto, registrar la devolución de lo que queda.';

// Primero vence, primero sale. Lo que falta vuelve en withoutStock: en la app queda como venta sin existencia, y aquí
// solo sirve para el aviso de la pantalla.
export function consume(item, baseQty) {
  const lots = item.lots.filter((l) => l.qty > 0).sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999'));
  let left = baseQty;
  for (const lot of lots) {
    const take = Math.min(lot.qty, left);
    lot.qty -= take;
    left -= take;
    if (left === 0) break;
  }
  return { withoutStock: left };
}

// Aproximación de los bocetos: devuelve al primer lote con existencia. En la app cada línea guarda el lote del que salió
// y vuelve a ese lote (propuesta, devoluciones).
export function restock(item, baseQty) {
  const target = item.lots.find((l) => l.qty > 0) ?? item.lots[0];
  target.qty += baseQty;
}

export function registerSale({ lines, totalDiscount, payments, customerId, credit, change = 0 }) {
  const number = `P-${String(store.nextSale).padStart(6, '0')}`;
  store.nextSale += 1;
  for (const line of lines) {
    const item = items.find((i) => i.id === line.itemId);
    if (item.kind === 'service') continue;
    const unit = item.saleUnits.find((u) => u.key === line.unitKey);
    consume(item, Math.round((line.qty * unit.factor) / 1000));
  }
  const sale = { number, at: stamp(), user: currentUser(), lines, totalDiscount, payments, change, customerId, credit, status: 'activa' };
  sales.push(sale);
  return sale;
}

// Las validaciones de la pantalla se repiten aquí, como en la capa de datos de la app (RD-32).
export function voidSale(sale, reason) {
  if (store.cash.closed) throw new Error(CASH_CLOSED);
  if (sale.returns?.length) throw new Error(VOID_WITH_RETURNS);
  for (const line of sale.lines) {
    const item = items.find((i) => i.id === line.itemId);
    if (item.kind === 'service') continue;
    const unit = item.saleUnits.find((u) => u.key === line.unitKey);
    restock(item, Math.round((line.qty * unit.factor) / 1000));
  }
  Object.assign(sale, { status: 'anulada', voidReason: reason, voidedBy: currentUser(), voidedAt: stamp() });
}

// Devuelve primero contra lo que el cliente debe de esa venta; solo el resto sale en efectivo de la caja de hoy.
export function previewReturn(sale, returned) {
  const amount = returned.reduce((sum, { line, qty }) => sum + refundFor(sale, sale.lines.indexOf(line), qty), 0);
  const owed = sale.customerId ? Math.min(saleCredit(sale), Math.max(customerBalance(sale.customerId), 0)) : 0;
  const toCredit = Math.min(amount, owed);
  return { amount, toCredit, cash: amount - toCredit };
}

export function registerReturn(sale, returned, reason) {
  if (store.cash.closed) throw new Error(CASH_CLOSED);
  for (const { line, qty } of returned) {
    if (qty <= 0 || qty > line.qty - (line.returned ?? 0)) throw new Error('La cantidad a devolver pasa lo vendido.');
  }
  const entry = { at: stamp(), ...previewReturn(sale, returned), reason, user: currentUser() };
  for (const { line, qty } of returned) {
    const item = items.find((i) => i.id === line.itemId);
    const unit = item.saleUnits.find((u) => u.key === line.unitKey);
    restock(item, Math.round((qty * unit.factor) / 1000));
    line.returned = (line.returned ?? 0) + qty;
  }
  sale.returns = [...(sale.returns ?? []), entry];
  return entry;
}

export function registerCreditPayment(customerId, payments) {
  const amount = payments.reduce((sum, p) => sum + p.amount, 0);
  creditPayments.push({ customerId, at: stamp(), amount, payments, user: currentUser() });
  return amount;
}

export function registerWithdrawal(amount, reason) {
  cashWithdrawals.push({ at: stamp(), amount, reason, user: currentUser() });
}

export function openCash() {
  Object.assign(store.cash, { open: true, openedAt: stamp(), fund: settings.cashFund });
}

// Un cierre por día: si el de hoy se reabrió, el nuevo cierre reemplaza esa fila en vez de sumar otra.
export function closeCash(expected, counted) {
  const closing = { date: TODAY, expected, counted, user: currentUser(), reopened: false };
  const reopened = closings.find((c) => c.date === TODAY);
  if (reopened) Object.assign(reopened, closing);
  else closings.push(closing);
  Object.assign(store.cash, { open: false, closed: true });
  return reopened ?? closing;
}

// Costo por unidad base a partir del costo de la unidad en que llegó: un saco de 100 lb a L 950.00 deja la libra a L 9.50.
export const baseCost = (cost, factor) => Math.round((cost * 1000) / factor);
