// Estado de los bocetos mientras la página está abierta. Nada se guarda: al recargar vuelven los datos de ejemplo.
import { TODAY, cashWithdrawals, creditPayments, customers, sales } from './data.js';

export const store = {
  role: 'cajero',
  // La caja del día empieza cerrada para mostrar que la primera venta pide abrirla.
  cash: { open: false, openedAt: null, fund: 0, closed: false, counted: null },
  cart: [],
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

// Parte de cada línea en el descuento al total, proporcional a su total. El residuo del redondeo va a las líneas de
// mayor fracción, para que las partes sumen exacto el descuento y una devolución completa devuelva lo cobrado.
export function discountShares(sale) {
  const totals = sale.lines.map(lineTotal);
  const base = totals.reduce((a, b) => a + b, 0);
  const discount = sale.totalDiscount ?? 0;
  if (!discount || !base) return totals.map(() => 0);
  const shares = totals.map((t) => Math.floor((discount * t) / base));
  let left = discount - shares.reduce((a, b) => a + b, 0);
  const order = totals.map((t, i) => [(discount * t) % base, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left === 0) break;
    shares[i] += 1;
    left -= 1;
  }
  return shares;
}

// Lo que el cliente pagó por cada línea: su total menos su parte del descuento al total.
export function lineNet(sale, index) {
  return lineTotal(sale.lines[index]) - discountShares(sale)[index];
}

// Monto a devolver por `qty` más de la línea. Se calcula como diferencia de acumulados para que varias devoluciones
// parciales sumen lo mismo que una sola.
export function refundFor(sale, index, qty) {
  const line = sale.lines[index];
  const net = lineNet(sale, index);
  const done = line.returned ?? 0;
  return Math.round((net * (done + qty)) / line.qty) - Math.round((net * done) / line.qty);
}

export const returnedAmount = (sale) => (sale.returns ?? []).reduce((sum, r) => sum + r.amount, 0);

// Lo que queda debiendo de la venta: el crédito menos lo que las devoluciones ya le rebajaron.
export function saleCredit(sale) {
  return sale.credit - (sale.returns ?? []).reduce((sum, r) => sum + (r.toCredit ?? 0), 0);
}

// Un descuento por porcentaje guarda la tasa en centésimas de punto, para recalcularlo si cambia la cantidad o el precio.
export function discountFor(base, rate, fixed) {
  return rate === null || rate === undefined ? Math.min(fixed, base) : Math.round((base * rate) / 10000);
}

export function customerBalance(customerId) {
  const bought = sales.filter((s) => s.customerId === customerId && s.status === 'activa').reduce((sum, s) => sum + saleCredit(s), 0);
  const paid = creditPayments.filter((p) => p.customerId === customerId).reduce((sum, p) => sum + p.amount, 0);
  return bought - paid;
}

export function customerById(id) {
  return customers.find((c) => c.id === id);
}

export function todaySales() {
  return sales.filter((s) => s.at.startsWith(TODAY));
}

// Resumen de Inicio: lo vendido hoy, ya sin devoluciones, y lo que los clientes deben en total.
export function daySummary() {
  const active = todaySales().filter((s) => s.status === 'activa');
  const sold = active.reduce((sum, s) => sum + saleTotal(s) - returnedAmount(s), 0);
  const balances = customers.map((c) => customerBalance(c.id)).filter((b) => b > 0);
  return { count: active.length, sold, receivable: balances.reduce((sum, b) => sum + b, 0), debtors: balances.length };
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
  // Una venta con devoluciones no se puede anular, así que basta con las devoluciones de hoy en ventas activas.
  const returns = sales
    .filter((s) => s.status === 'activa')
    .flatMap((s) => s.returns ?? [])
    .filter((r) => r.at.startsWith(TODAY))
    .reduce((sum, r) => sum + r.cash, 0);
  const withdrawals = cashWithdrawals.filter((w) => w.at.startsWith(TODAY)).reduce((sum, w) => sum + w.amount, 0);
  const expected = store.cash.fund + byMethod.Efectivo + credit.Efectivo - returns - withdrawals;
  return { byMethod, credit, returns, withdrawals, expected };
}
