// Fase 13, prueba de carga: arma una base de 5 años de una sucursal con la API de la app, día por día.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate } from '../../src/main/db/migrate.js';
import { runSetup } from '../../src/main/auth/sessions.js';
import { formatDate } from '../../src/renderer/js/shared/format.js';
import { UsageError, openApi, readOptions, runTool, saleTotal } from './comun.js';

const USAGE = 'Uso: node herramientas/prueba-carga/generar.js --base <archivo.db> [--dias 1826] [--ventas-por-dia 230]';
const PRODUCTS = 500;
const SERVICES = 20;
const CUSTOMERS = 300;
const PASSWORD = 'clave-carga-1';
const FIRST_DAY = Date.UTC(2021, 0, 4, 14, 0); // Lunes, 08:00 en Honduras.
// Por acabarse: 10 unidades o menos.
const MIN_QUANTITY_MILLI = 10_000;

// Generador con semilla (mulberry32): los mismos datos cada vez.
let seed = 20210104;
function next() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min, max) => min + Math.floor(next() * (max - min + 1));
const pick = (list) => list[int(0, list.length - 1)];
// Precio en centavos redondeado a L 5, cargado a lo barato: con L 20 a L 3,000, la mitad cuesta menos de L 70.
const price = (minCents, maxCents) => Math.round(Math.exp(Math.log(minCents) + next() ** 2 * Math.log(maxCents / minCents)) / 500) * 500;

await runTool(USAGE, async () => {
  const values = readOptions(
    { base: { type: 'string' }, dias: { type: 'string', default: '1826' }, 'ventas-por-dia': { type: 'string', default: '230' } },
    ['dias', 'ventas-por-dia'],
  );
  if (!values.base) throw new UsageError('Falta --base <archivo.db>.');
  if (fs.existsSync(values.base)) throw new UsageError(`${values.base} ya existe. Elegir otro archivo.`);
  await generate(values.base, values.dias, values['ventas-por-dia']);
});

async function generate(file, days, salesPerDay) {
  let time = FIRST_DAY;
  const now = () => new Date(time);
  const db = openDatabase(file);
  // Solo para armar la base más rápido: la app abre siempre con synchronous=FULL.
  db.pragma('synchronous = OFF');
  migrate(db);
  await runSetup(
    db,
    {
      branchName: 'Principal',
      superadminUsername: 'moises',
      superadminPassword: PASSWORD,
      adminPassword: PASSWORD,
      cashierPassword: PASSWORD,
    },
    { now },
  );
  const { sessions, call } = openApi(db, now);
  await sessions.login({ username: 'moises', password: PASSWORD });
  call('settings.update', { ...call('settings.branch'), minQuantityMilli: MIN_QUANTITY_MILLI });
  await sessions.login({ username: 'cajero', password: PASSWORD });
  await sessions.changePassword({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-nueva` });

  const categories = ['Medicinas', 'Vacunas', 'Alimentos', 'Accesorios', 'Higiene', 'Antiparasitarios'].map((name) =>
    call('categories.create', { name }),
  );
  const units = ['pastilla', 'frasco', 'libra', 'unidad', 'sobre'].map((name) => call('units.create', { name }));
  const products = [];
  for (let i = 1; i <= PRODUCTS; i++) {
    // Uno de cada cinco es alimento a granel: se vende por libra (L 15 a L 35) o por saco de 100 libras, un 15 % más barato.
    const fraction = i % 5 === 0;
    const priceCents = fraction ? int(15, 35) * 100 : price(2_000, 300_000);
    const costCents = Math.round(priceCents * 0.65);
    const p = call('products.create', {
      code: `P-${String(i).padStart(4, '0')}`,
      name: `${pick(['Meloxicam', 'Ivermectina', 'Concentrado', 'Collar', 'Shampoo', 'Vitaminas', 'Desparasitante', 'Jeringa'])} ${i}`,
      categoryId: pick(categories).id,
      unitId: fraction ? units[2].id : pick(units).id,
      allowsFraction: fraction,
      tracksExpiry: i % 3 === 0,
      costCents,
      priceCents,
    });
    const forms = [{ id: null, factorMilli: 1000, priceCents }];
    if (fraction) {
      const sackCents = priceCents * 85;
      const unit = call('saleUnits.create', { itemId: p.id, name: 'Saco de 100 libras', factorMilli: 100_000, priceCents: sackCents });
      forms.push({ id: unit.saleUnits[0].id, factorMilli: 100_000, priceCents: sackCents });
    }
    // Cada lunes se piden dos semanas de lo vendido si la existencia no alcanza para otra semana más el punto de pedido:
    // los productos con el punto más bajo quedan a veces en Por acabarse.
    const reorderMilli = fraction ? int(1, 3) * 100_000 : int(4, 60) * 1000;
    products.push({ id: p.id, fraction, tracksExpiry: i % 3 === 0, costCents, forms, reorderMilli, stock: 0, sold: 0 });
  }
  const services = [];
  for (let i = 1; i <= SERVICES; i++) {
    services.push(
      call('services.create', { code: `S-${String(i).padStart(3, '0')}`, name: `Servicio ${i}`, priceCents: price(10_000, 150_000) }),
    );
  }
  const customers = [];
  for (let i = 1; i <= CUSTOMERS; i++) {
    const creditLimitCents = int(4, 40) * 50_000;
    customers.push({ ...call('customers.create', { name: `Cliente ${i}`, creditLimitCents }), creditLimitCents, balance: 0 });
  }
  const counts = { overLimit: 0, adjustments: 0, adjustmentVoids: 0, paymentVoids: 0, withdrawalVoids: 0 };

  function restock(first) {
    const expiresOn = formatDate(new Date(time + 365 * 86_400_000));
    const entries = products
      .filter((p) => first || p.stock < p.sold + p.reorderMilli)
      .map((p) => {
        const quantityMilli = first ? (p.fraction ? 1_000_000 : 200_000) : Math.max(24_000, p.sold * 2);
        p.stock += quantityMilli;
        const expiry = p.tracksExpiry ? expiresOn : null;
        return { id: crypto.randomUUID(), itemId: p.id, saleUnitId: null, quantityMilli, unitCostCents: p.costCents, expiresOn: expiry };
      });
    for (let i = 0; i < entries.length; i += 20) call('inventory.entries', { lines: entries.slice(i, i + 20) });
    for (const p of products) p.sold = 0;
  }

  // Una venta de 1 a 4 líneas: el 5 % a crédito con una parte pagada, el 10 % con pago mixto. El crédito queda dentro
  // del límite del cliente; solo el 3 % de los que lo pasarían se acepta pasado.
  function sale(day) {
    const lines = [];
    for (let n = int(1, 4); n > 0; n--) {
      if (next() < 0.15) {
        const s = pick(services);
        lines.push({ itemId: s.id, saleUnitId: null, quantityMilli: 1000, priceCents: s.priceCents, discount: null });
        continue;
      }
      const p = pick(products);
      if (lines.some((l) => l.itemId === p.id)) continue;
      const form = p.forms.length > 1 && next() < 0.1 ? p.forms[1] : p.forms[0];
      const quantityMilli = form.factorMilli > 1000 ? 1000 : p.fraction ? int(1, 40) * 250 : next() < 0.7 ? 1000 : int(2, 3) * 1000;
      const base = (quantityMilli * form.factorMilli) / 1000;
      p.stock -= base;
      p.sold += base;
      const discount = next() < 0.05 ? { kind: 'percent', value: 1000 } : null;
      lines.push({ itemId: p.id, saleUnitId: form.id, quantityMilli, priceCents: form.priceCents, discount });
    }
    if (lines.length === 0) return;
    const total = saleTotal(lines);
    let customer = next() < 0.05 ? pick(customers) : null;
    let paid = customer ? Math.floor(total * next() * 0.5) : total;
    const overLimit = customer !== null && customer.balance + total - paid > customer.creditLimitCents;
    if (overLimit && next() >= 0.03) {
      customer = null;
      paid = total;
    }
    let payments = [];
    if (paid > 1 && next() < 0.1) {
      const cash = int(1, paid - 1);
      payments = [
        { method: 'cash', amountCents: cash },
        { method: 'card', amountCents: paid - cash },
      ];
    } else if (paid > 0) {
      payments = [{ method: next() < 0.8 ? 'cash' : 'transfer', amountCents: paid }];
    }
    const credit = customer && paid < total;
    const saved = call('sales.create', {
      id: crypto.randomUUID(),
      lines,
      totalDiscount: null,
      payments,
      cashReceivedCents: null,
      credit: credit ? { customerId: customer.id, overLimitAccepted: overLimit } : null,
    }).sale;
    if (credit) customer.balance += total - paid;
    if (credit && overLimit) counts.overLimit++;
    day.sales.push(saved);
  }

  // Abonos: cada cliente con saldo abona cerca de una vez al mes, casi siempre la mitad o más; el 2 % se anula.
  function creditPayments() {
    for (const c of customers.filter((x) => x.balance > 0 && next() < 0.04)) {
      // Las devoluciones y anulaciones bajan el saldo: se lee el de la app.
      c.balance = call('customers.get', { id: c.id }).balanceCents;
      if (c.balance <= 0) continue;
      const amount = next() < 0.4 ? c.balance : Math.max(1, Math.round(c.balance * (0.5 + next() * 0.5)));
      const id = crypto.randomUUID();
      call('credit.pay', { id, customerId: c.id, payments: [{ method: 'cash', amountCents: amount }], cashReceivedCents: null });
      c.balance -= amount;
      if (next() < 0.02) {
        call('credit.voidPayment', { id: crypto.randomUUID(), paymentId: id, reason: 'Abono registrado dos veces' });
        c.balance += amount;
        counts.paymentVoids++;
      }
    }
  }

  // Ajustes: uno de cada cuatro días se resta algo dañado o perdido, y una vez por semana un conteo corrige la existencia.
  // El 5 % se anula el mismo día.
  function adjustments(d) {
    const list = [];
    if (next() < 0.25) list.push({ reason: next() < 0.6 ? 'damaged' : 'lost', direction: 'out', quantityMilli: int(1, 3) * 1000 });
    if (d % 7 === 3) list.push({ reason: 'count', direction: next() < 0.5 ? 'in' : 'out', quantityMilli: int(1, 5) * 1000 });
    for (const a of list) {
      const p = pick(products.filter((x) => x.stock >= a.quantityMilli + 20_000 && (a.direction === 'out' || !x.tracksExpiry)));
      const id = crypto.randomUUID();
      call('inventory.adjust', { id, itemId: p.id, ...a, lotId: null, expiresOn: null, note: null });
      p.stock += a.direction === 'in' ? a.quantityMilli : -a.quantityMilli;
      counts.adjustments++;
      if (next() < 0.05) {
        call('inventory.void', { id: crypto.randomUUID(), operationId: id, reason: 'Se registró en el producto equivocado' });
        p.stock += a.direction === 'in' ? -a.quantityMilli : a.quantityMilli;
        counts.adjustmentVoids++;
      }
    }
  }

  for (let d = 0; d < days; d++) {
    time = FIRST_DAY + d * 86_400_000;
    // Domingo cerrado. A las 08:00 de Honduras la fecha UTC es la misma que la local.
    if (new Date(time).getUTCDay() === 0) continue;
    await sessions.login({ username: 'cajero', password: `${PASSWORD}-nueva` });
    call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });
    if (d % 7 === 0) restock(d === 0);
    const day = { sales: [] };
    const count = int(Math.round(salesPerDay * 0.8), Math.round(salesPerDay * 1.2));
    const step = Math.floor((10 * 60 * 60_000) / count);
    for (let i = 0; i < count; i++) {
      time += step;
      sale(day);
    }
    creditPayments();
    adjustments(d);
    const returnable = day.sales.filter((s) => s.lines.some((l) => l.kind === 'product'));
    if (returnable.length && next() < 0.5) {
      const s = pick(returnable);
      const line = s.lines.find((l) => l.kind === 'product');
      call('sales.return', {
        id: crypto.randomUUID(),
        saleId: s.id,
        reason: 'Producto equivocado',
        lines: [{ saleLineId: line.id, quantityMilli: line.qtyMilli }],
      });
      day.sales.splice(day.sales.indexOf(s), 1);
    }
    if (day.sales.length && next() < 0.3) {
      call('sales.void', { id: crypto.randomUUID(), saleId: pick(day.sales).id, reason: 'Cobro repetido' });
    }
    const withdrawal = crypto.randomUUID();
    call('cash.withdraw', { id: withdrawal, amountCents: int(10, 200) * 100, reason: 'Compra de bolsas' });
    if (next() < 0.03) {
      call('cash.voidWithdrawal', { id: crypto.randomUUID(), withdrawalId: withdrawal, reason: 'Monto equivocado' });
      call('cash.withdraw', { id: crypto.randomUUID(), amountCents: int(10, 200) * 100, reason: 'Compra de bolsas' });
      counts.withdrawalVoids++;
    }
    time += 30 * 60_000;
    const { session } = call('cash.status');
    call('cash.close', { id: crypto.randomUUID(), countedCashCents: session.summary.expectedCashCents });
    if (d % 30 === 0) console.log(`${formatDate(now())}: ${db.prepare('SELECT count(*) FROM sales').pluck().get()} ventas`);
  }
  db.pragma('wal_checkpoint(TRUNCATE)');
  const total = db.prepare('SELECT count(*) FROM sales').pluck().get();
  db.close();
  console.log(
    `Listo: ${total} ventas en ${file}. Ajustes ${counts.adjustments} (${counts.adjustmentVoids} anulados), ` +
      `abonos anulados ${counts.paymentVoids}, salidas anuladas ${counts.withdrawalVoids}, créditos sobre el límite ${counts.overLimit}.`,
  );
}
