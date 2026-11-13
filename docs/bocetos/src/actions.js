// Lo que cambia datos en los bocetos: ventas, abonos, entradas, ajustes y caja. En la app esto vive en la capa de datos.
import { TODAY, cashWithdrawals, creditPayments, items, sales, settings, users } from './data.js';
import { store } from './store.js';

function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const stamp = () => `${TODAY} ${nowTime()}`;
export const currentUser = () => users[store.role];

// Primero vence, primero sale. Lo que falta se registra como venta sin existencia: suma y rebaja en el mismo lote.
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

export function voidSale(sale, reason) {
  for (const line of sale.lines) {
    const item = items.find((i) => i.id === line.itemId);
    if (item.kind === 'service') continue;
    const unit = item.saleUnits.find((u) => u.key === line.unitKey);
    restock(item, Math.round((line.qty * unit.factor) / 1000));
  }
  Object.assign(sale, { status: 'anulada', voidReason: reason, voidedBy: currentUser(), voidedAt: stamp() });
}

export function registerReturn(sale, returned, amount, reason) {
  for (const { line, qty } of returned) {
    const item = items.find((i) => i.id === line.itemId);
    const unit = item.saleUnits.find((u) => u.key === line.unitKey);
    restock(item, Math.round((qty * unit.factor) / 1000));
    line.returned = (line.returned ?? 0) + qty;
  }
  sale.returns = [...(sale.returns ?? []), { at: stamp(), amount, reason, user: currentUser() }];
  store.returnsToday += amount;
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
