// Fase 13, prueba de carga: arma una base de 5 años de una sucursal con la API de la app, día por día.
// Uso: node herramientas/prueba-carga/generar.js --base <archivo.db> [--dias 1826] [--ventas-por-dia 230]
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate } from '../../src/main/db/migrate.js';
import { createSessions, runSetup } from '../../src/main/auth/sessions.js';
import { createApi } from '../../src/main/api.js';
import { computeSale } from '../../src/renderer/js/shared/sales.js';

const { values } = parseArgs({
  options: { base: { type: 'string' }, dias: { type: 'string', default: '1826' }, 'ventas-por-dia': { type: 'string', default: '230' } },
});
if (!values.base) {
  console.error('Falta --base <archivo.db>.');
  process.exit(2);
}
if (fs.existsSync(values.base)) {
  console.error(`${values.base} ya existe. Elegir otro archivo.`);
  process.exit(2);
}
const DAYS = Number(values.dias);
const SALES_PER_DAY = Number(values['ventas-por-dia']);
const PRODUCTS = 500;
const SERVICES = 20;
const CUSTOMERS = 300;
const PASSWORD = 'clave-carga-1';
const FIRST_DAY = Date.UTC(2021, 0, 4, 14, 0); // Lunes, 08:00 en Honduras.

// Generador con semilla (mulberry32): la misma base cada vez.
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

let time = FIRST_DAY;
const now = () => new Date(time);
const db = openDatabase(values.base);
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
const sessions = createSessions({ db, now, idleMinutes: 10 ** 9 });
const api = createApi({ db, version: 'carga', logError: (entry) => console.error(entry), sessions, now });
const call = (name, args) => {
  const response = api.call(name, args);
  if (!response.ok) throw new Error(`${name}: ${response.message}`);
  return response.value;
};
await sessions.login({ username: 'cajero', password: PASSWORD });
await sessions.changePassword({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-nueva` });

const categories = ['Medicinas', 'Vacunas', 'Alimentos', 'Accesorios', 'Higiene', 'Antiparasitarios'].map((name) =>
  call('categories.create', { name }),
);
const units = ['pastilla', 'frasco', 'libra', 'unidad', 'sobre'].map((name) => call('units.create', { name }));
const products = [];
for (let i = 1; i <= PRODUCTS; i++) {
  const fraction = i % 5 === 0;
  const priceCents = int(500, 250_000);
  const p = call('products.create', {
    code: `P-${String(i).padStart(4, '0')}`,
    name: `${pick(['Meloxicam', 'Ivermectina', 'Concentrado', 'Collar', 'Shampoo', 'Vitaminas', 'Desparasitante', 'Jeringa'])} ${i}`,
    categoryId: pick(categories).id,
    unitId: fraction ? units[2].id : pick(units).id,
    allowsFraction: fraction,
    tracksExpiry: i % 3 === 0,
    costCents: Math.round(priceCents * 0.65),
    priceCents,
  });
  const forms = [{ id: null, factorMilli: 1000, priceCents }];
  if (fraction) {
    const unit = call('saleUnits.create', { itemId: p.id, name: 'Saco de 100 libras', factorMilli: 100_000, priceCents: priceCents * 90 });
    forms.push({ id: unit.saleUnits[0].id, factorMilli: 100_000, priceCents: priceCents * 90 });
  }
  products.push({ id: p.id, fraction, tracksExpiry: i % 3 === 0, costCents: Math.round(priceCents * 0.65), forms, stock: 0, sold: 0 });
}
const services = [];
for (let i = 1; i <= SERVICES; i++) {
  services.push(
    call('services.create', { code: `S-${String(i).padStart(3, '0')}`, name: `Servicio ${i}`, priceCents: int(5000, 150_000) }),
  );
}
const customers = [];
for (let i = 1; i <= CUSTOMERS; i++) {
  customers.push({ ...call('customers.create', { name: `Cliente ${i}`, creditLimitCents: int(500_000, 5_000_000) }), balance: 0 });
}

function restock(day) {
  const expiresOn = new Date(time + 365 * 86_400_000).toISOString().slice(0, 10);
  const entries = products
    .filter((p) => p.stock < 50_000 || day === 0)
    .map((p) => {
      const quantityMilli = Math.max(200_000, p.sold * 2);
      p.stock += quantityMilli;
      p.sold = 0;
      const expiry = p.tracksExpiry ? expiresOn : null;
      return { id: crypto.randomUUID(), itemId: p.id, saleUnitId: null, quantityMilli, unitCostCents: p.costCents, expiresOn: expiry };
    });
  for (let i = 0; i < entries.length; i += 20) call('inventory.entries', { lines: entries.slice(i, i + 20) });
}

// Una venta de 1 a 5 líneas: el 5 % a crédito con una parte pagada, el 10 % con pago mixto.
function sale(day) {
  const lines = [];
  for (let n = int(1, 5); n > 0; n--) {
    if (next() < 0.15) {
      const s = pick(services);
      lines.push({ itemId: s.id, saleUnitId: null, quantityMilli: 1000, priceCents: s.priceCents, discount: null });
      continue;
    }
    const p = pick(products);
    if (lines.some((l) => l.itemId === p.id)) continue;
    const form = p.forms.length > 1 && next() < 0.1 ? p.forms[1] : p.forms[0];
    const quantityMilli = form.factorMilli > 1000 ? 1000 : p.fraction ? int(1, 40) * 250 : int(1, 3) * 1000;
    const base = (quantityMilli * form.factorMilli) / 1000;
    p.stock -= base;
    p.sold += base;
    const discount = next() < 0.05 ? { kind: 'percent', value: 1000 } : null;
    lines.push({ itemId: p.id, saleUnitId: form.id, quantityMilli, priceCents: form.priceCents, discount });
  }
  if (lines.length === 0) return;
  const { total } = computeSale(
    lines.map((l) => ({ priceCents: l.priceCents, qtyMilli: l.quantityMilli, discount: l.discount })),
    null,
  );
  const customer = next() < 0.05 ? pick(customers) : null;
  const paid = customer ? Math.floor(total * next() * 0.5) : total;
  let payments = [];
  if (paid > 0 && next() < 0.1 && paid > 1) {
    const cash = int(1, paid - 1);
    payments = [
      { method: 'cash', amountCents: cash },
      { method: 'card', amountCents: paid - cash },
    ];
  } else if (paid > 0) {
    payments = [{ method: next() < 0.8 ? 'cash' : 'transfer', amountCents: paid }];
  }
  const saved = call('sales.create', {
    id: crypto.randomUUID(),
    lines,
    totalDiscount: null,
    payments,
    cashReceivedCents: null,
    credit: customer && paid < total ? { customerId: customer.id, overLimitAccepted: true } : null,
  }).sale;
  if (customer && paid < total) customer.balance += total - paid;
  day.sales.push(saved);
}

for (let d = 0; d < DAYS; d++) {
  time = FIRST_DAY + d * 86_400_000;
  // Domingo cerrado.
  if (new Date(time).getUTCDay() === 0) continue;
  await sessions.login({ username: 'cajero', password: `${PASSWORD}-nueva` });
  call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });
  if (d % 7 === 0) restock(d);
  const day = { sales: [] };
  const count = int(Math.round(SALES_PER_DAY * 0.8), Math.round(SALES_PER_DAY * 1.2));
  const step = Math.floor((10 * 60 * 60_000) / count);
  for (let i = 0; i < count; i++) {
    time += step;
    sale(day);
  }
  for (const c of customers.filter((x) => x.balance > 0 && next() < 0.03)) {
    // Las devoluciones y anulaciones bajan el saldo: se lee el de la app.
    c.balance = call('customers.get', { id: c.id }).balanceCents;
    if (c.balance <= 0) continue;
    const amount = int(1, c.balance);
    call('credit.pay', {
      id: crypto.randomUUID(),
      customerId: c.id,
      payments: [{ method: 'cash', amountCents: amount }],
      cashReceivedCents: null,
    });
    c.balance -= amount;
  }
  const returnable = day.sales.filter((s) => s.lines.some((l) => l.kind === 'product'));
  if (returnable.length && next() < 0.5) {
    const s = pick(returnable);
    const line = s.lines.find((l) => l.kind === 'product');
    const response = api.call('sales.return', {
      id: crypto.randomUUID(),
      saleId: s.id,
      reason: 'Producto equivocado',
      lines: [{ saleLineId: line.id, quantityMilli: line.qtyMilli }],
    });
    if (response.ok) day.sales.splice(day.sales.indexOf(s), 1);
  }
  if (day.sales.length && next() < 0.3) {
    const s = pick(day.sales);
    api.call('sales.void', { id: crypto.randomUUID(), saleId: s.id, reason: 'Cobro repetido' });
  }
  call('cash.withdraw', { id: crypto.randomUUID(), amountCents: int(1000, 20_000), reason: 'Compra de bolsas' });
  time += 30 * 60_000;
  const { session } = call('cash.status');
  call('cash.close', { id: crypto.randomUUID(), countedCashCents: session.summary.expectedCashCents });
  if (d % 30 === 0)
    console.log(`${new Date(time).toISOString().slice(0, 10)}: ${db.prepare('SELECT count(*) FROM sales').pluck().get()} ventas`);
}
db.pragma('wal_checkpoint(TRUNCATE)');
const total = db.prepare('SELECT count(*) FROM sales').pluck().get();
db.close();
console.log(`Listo: ${total} ventas en ${values.base}.`);
