// Estado de los bocetos mientras la página está abierta. Nada se guarda: al recargar vuelven los datos de ejemplo.
import { TODAY, cashWithdrawals, creditPayments, customers, sales } from './data.js';

export const store = {
  role: 'cajero',
  // La caja del día empieza cerrada para mostrar que la primera venta pide abrirla.
  cash: { open: false, openedAt: null, fund: 0, closed: false, counted: null },
  cart: [],
  returnsToday: 0,
  nextSale: 124,
  // Página, tamaño y filtros de cada lista, para conservarlos al volver de un detalle (RD-19).
  lists: {},
};

export function listState(key) {
  store.lists[key] ??= {};
  return store.lists[key];
}

export function saleTotal(sale) {
  return sale.lines.reduce((sum, l) => sum + lineTotal(l), 0) - (sale.totalDiscount ?? 0);
}

// Precio por cantidad en la unidad de venta, menos el descuento de la línea, redondeado al centavo.
export function lineTotal(line) {
  return Math.round((line.price * line.qty) / 1000) - line.discount;
}

export function customerBalance(customerId) {
  const bought = sales.filter((s) => s.customerId === customerId && s.status === 'activa').reduce((sum, s) => sum + s.credit, 0);
  const paid = creditPayments.filter((p) => p.customerId === customerId).reduce((sum, p) => sum + p.amount, 0);
  return bought - paid;
}

export function customerById(id) {
  return customers.find((c) => c.id === id);
}

export function todaySales() {
  return sales.filter((s) => s.at.startsWith(TODAY));
}

// Resumen del cierre del día: lo que entra y sale de la gaveta.
export function cashSummary() {
  const byMethod = { Efectivo: 0, Transferencia: 0, Tarjeta: 0 };
  for (const s of todaySales().filter((x) => x.status === 'activa')) {
    for (const p of s.payments) byMethod[p.method] += p.amount;
  }
  const credit = { Efectivo: 0, Transferencia: 0, Tarjeta: 0 };
  for (const cp of creditPayments.filter((x) => x.at.startsWith(TODAY))) {
    for (const p of cp.payments) credit[p.method] += p.amount;
  }
  const returns = store.returnsToday;
  const withdrawals = cashWithdrawals.filter((w) => w.at.startsWith(TODAY)).reduce((sum, w) => sum + w.amount, 0);
  const expected = store.cash.fund + byMethod.Efectivo + credit.Efectivo - returns - withdrawals;
  return { byMethod, credit, returns, withdrawals, expected };
}
