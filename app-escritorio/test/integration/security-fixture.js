import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { createApi } from '../../src/main/api.js';
import { createSessions } from '../../src/main/auth/sessions.js';
import { ok } from './cloud-helpers.js';
import { fakeClock, loginReady, openCashToday, PASSWORDS, preparedDb } from './helpers.js';

export const SUPERADMIN = 'moises';
export const PENDING = { username: 'cajero.nuevo', password: 'clave-inicial-1' };
const uuid = () => crypto.randomUUID();
const PRINTER = 'Térmica de mostrador';

// Todas las tablas de la base, fila por fila, para comprobar que un pedido rechazado no dejó nada escrito.
export function dump(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
  return Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]));
}

// Sucursal con un poco de todo: caja abierta, producto con existencia, servicio, cliente con crédito, ventas, abono y
// salida de efectivo. Deja un cajero con la clave inicial sin cambiar y la sesión cerrada.
export async function securityShop(t) {
  const ctx = await preparedDb(t);
  const { api, sessions } = ctx;
  const call = (name, args) => ok(api.call(name, args));
  const admin = await loginReady(sessions, 'administrador');
  openCashToday(api);
  const category = call('categories.create', { name: 'Medicinas' });
  const unit = call('units.create', { name: 'pastilla' });
  const spareCategory = call('categories.create', { name: 'Alimentos' });
  const spareUnit = call('units.create', { name: 'libra' });
  const product = call('products.create', {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 250,
  });
  const saleUnit = call('saleUnits.create', { itemId: product.id, name: 'Caja de 10', factorMilli: 10000, priceCents: 2300 }).saleUnits[0];
  const service = call('services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 });
  const customer = call('customers.create', { name: 'Juan Pérez', creditLimitCents: 500000 });
  call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 100000, unitCostCents: 100, expiresOn: null });
  const line = (quantityMilli) => ({ itemId: product.id, saleUnitId: null, quantityMilli, priceCents: 250, discount: null });
  const cashSale = (quantityMilli) =>
    call('sales.create', {
      id: uuid(),
      lines: [line(quantityMilli)],
      totalDiscount: null,
      payments: [{ method: 'cash', amountCents: (quantityMilli / 1000) * 250 }],
      cashReceivedCents: null,
    }).sale;
  const saleToVoid = cashSale(2000);
  const saleToReturn = cashSale(3000);
  const creditSale = call('sales.create', {
    id: uuid(),
    lines: [line(4000)],
    totalDiscount: null,
    payments: [],
    cashReceivedCents: null,
    credit: { customerId: customer.id, overLimitAccepted: false },
  }).sale;
  const payment = call('credit.pay', { id: uuid(), customerId: customer.id, payments: [{ method: 'cash', amountCents: 500 }] });
  const withdrawal = call('cash.withdraw', { id: uuid(), amountCents: 100, reason: 'Agua' }).session.withdrawals[0];
  // Un producto sin ventas, para poder anular su entrada.
  const unsold = call('products.create', {
    code: 'MED-002',
    name: 'Ivermectina 1 %',
    categoryId: category.id,
    unitId: unit.id,
    allowsFraction: false,
    tracksExpiry: false,
    costCents: 100,
    priceCents: 300,
  });
  call('inventory.entry', { id: uuid(), itemId: unsold.id, quantityMilli: 5000, unitCostCents: 120, expiresOn: null });
  const operation = call('inventory.kardex', { itemId: unsold.id }).rows[0];
  const branch = call('settings.branch');
  const cashSession = call('cash.status').session.id;
  const cashier = ctx.db.prepare("SELECT id FROM users WHERE username = 'cajero'").pluck().get();
  const pending = await api.call('users.create', { fullName: 'Cajero nuevo', username: PENDING.username, role: 'cajero', ...PENDING });
  if (!pending.ok) throw new Error(pending.message);
  sessions.logout();
  const cajero = await loginReady(sessions, 'cajero');
  sessions.logout();
  return {
    ...ctx,
    passwords: { administrador: admin.password, cajero: cajero.password, [SUPERADMIN]: PASSWORDS.superadmin },
    branch,
    ids: {
      category: category.id,
      unit: unit.id,
      spareCategory: spareCategory.id,
      spareUnit: spareUnit.id,
      product: product.id,
      saleUnit: saleUnit.id,
      service: service.id,
      customer: customer.id,
      saleToVoid: saleToVoid.id,
      saleToReturn: saleToReturn.id,
      saleLineToReturn: saleToReturn.lines[0].id,
      creditSale: creditSale.id,
      payment: payment.payment.id,
      withdrawal: withdrawal.id,
      operation: operation.id,
      cashSession,
      cashier,
      pendingCashier: pending.value.id,
    },
  };
}

// Impresora, diálogo para guardar y respaldo externo simulados: con ellos, las funciones que los usan responden bien
// cuando el permiso alcanza, y un rechazo solo puede venir del permiso.
const fakePrinter = () => ({ list: async () => [{ name: PRINTER, isDefault: true }], print: async () => {} });
const fakeReportFiles = () => ({ chooseSavePath: async () => null, renderPdf: async () => Buffer.from('%PDF-1.4') });
const fakeCloud = () => ({
  requestPackage: () => {},
  status: () => ({ connected: false }),
  connect: async () => ({ connected: true }),
  cancelConnect: () => ({ cancelled: true }),
  setRateLimit: () => ({ saved: true }),
  uploadNow: () => ({ requested: true }),
});

// Copia de la sucursal en memoria, con su propia sesión y su reloj: cada pedido de prueba empieza del mismo estado.
export function cloneShop(c) {
  const db = new Database(c.db.serialize());
  db.pragma('foreign_keys = ON');
  const clock = fakeClock(c.clock.now().toISOString());
  const sessions = createSessions({ db, now: clock.now });
  const logged = [];
  const api = createApi({
    db,
    version: '0.1.0',
    logError: (entry) => logged.push(entry),
    sessions,
    printer: fakePrinter(),
    reportFiles: fakeReportFiles(),
    cloudBackup: fakeCloud(),
    now: clock.now,
  });
  return { ...c, db, clock, sessions, api, logged };
}

const PRODUCT = { allowsFraction: false, tracksExpiry: false, costCents: 100 };
const closeCash = (call) => call('cash.close', { id: uuid(), countedCashCents: 0 });

// Pedidos válidos de cada función que cambia algo: con ellos, un rechazo se debe al permiso y no a los datos.
// before(call, clock), asíncrona, deja la sucursal lista para el pedido (por ejemplo, la caja cerrada para reabrirla).
function writeRequests({ ids, branch }) {
  const sale = () => ({
    id: uuid(),
    lines: [{ itemId: ids.product, saleUnitId: null, quantityMilli: 1000, priceCents: 250, discount: null }],
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: 250 }],
    cashReceivedCents: null,
  });
  const entry = () => ({ id: uuid(), itemId: ids.product, quantityMilli: 1000, unitCostCents: 100, expiresOn: null });
  return {
    'settings.setTheme': () => ({ args: { theme: 'dark' } }),
    'settings.update': () => ({ args: { ...branch, expiryWarningDays: 60 } }),
    'settings.setTestMode': () => ({ args: { testMode: false } }),
    'users.create': () => ({ args: { fullName: 'Ana López', username: 'ana', role: 'cajero', password: 'clave-ana-12' } }),
    'users.update': () => ({ args: { id: ids.pendingCashier, fullName: 'Cajero dos', username: 'cajero.nuevo', role: 'cajero' } }),
    'users.setActive': () => ({ args: { id: ids.pendingCashier, active: false } }),
    'users.resetPassword': () => ({ args: { id: ids.cashier, password: 'temporal-123' } }),
    'categories.create': () => ({ args: { name: 'Vacunas' } }),
    'categories.rename': () => ({ args: { id: ids.spareCategory, name: 'Alimento' } }),
    'categories.setActive': () => ({ args: { id: ids.spareCategory, active: false } }),
    'units.create': () => ({ args: { name: 'caja' } }),
    'units.rename': () => ({ args: { id: ids.spareUnit, name: 'libras' } }),
    'units.setActive': () => ({ args: { id: ids.spareUnit, active: false } }),
    'products.create': () => ({
      args: { ...PRODUCT, code: 'MED-003', name: 'Amoxicilina', categoryId: ids.category, unitId: ids.unit, priceCents: 200 },
    }),
    'products.update': () => ({
      args: {
        ...PRODUCT,
        id: ids.product,
        code: 'MED-001',
        name: 'Meloxicam 15 mg',
        categoryId: ids.category,
        unitId: ids.unit,
        priceCents: 260,
      },
    }),
    'products.setActive': () => ({ args: { id: ids.product, active: false } }),
    'saleUnits.create': () => ({ args: { itemId: ids.product, name: 'Caja de 20', factorMilli: 20000, priceCents: 4500 } }),
    'saleUnits.update': () => ({ args: { id: ids.saleUnit, name: 'Caja de 10 pastillas', factorMilli: 10000, priceCents: 2400 } }),
    'saleUnits.setActive': () => ({ args: { id: ids.saleUnit, active: false } }),
    'services.create': () => ({ args: { code: 'SER-002', name: 'Vacunación', priceCents: 15000 } }),
    'services.update': () => ({ args: { id: ids.service, code: 'SER-001', name: 'Consulta general', priceCents: 35000 } }),
    'services.setActive': () => ({ args: { id: ids.service, active: false } }),
    'inventory.entry': () => ({ args: entry() }),
    'inventory.entries': () => ({ args: { lines: [entry(), entry()] } }),
    'inventory.adjust': () => ({ args: { id: uuid(), itemId: ids.product, quantityMilli: 1000, direction: 'out', reason: 'damaged' } }),
    'inventory.void': () => ({ args: { id: uuid(), operationId: ids.operation, reason: 'Se registró dos veces' } }),
    'sales.create': () => ({ args: sale() }),
    'sales.void': () => ({ args: { id: uuid(), saleId: ids.saleToVoid, reason: 'Se marcó de más' } }),
    'sales.return': () => ({
      args: {
        id: uuid(),
        saleId: ids.saleToReturn,
        reason: 'No le sirvió',
        lines: [{ saleLineId: ids.saleLineToReturn, quantityMilli: 1000 }],
      },
    }),
    'customers.create': () => ({ args: { name: 'Ana Martínez', creditLimitCents: 100000 } }),
    'customers.update': () => ({ args: { id: ids.customer, name: 'Juan Pérez López', creditLimitCents: 500000 } }),
    'customers.setActive': () => ({ args: { id: ids.customer, active: false } }),
    'credit.pay': () => ({ args: { id: uuid(), customerId: ids.customer, payments: [{ method: 'cash', amountCents: 100 }] } }),
    'credit.voidPayment': () => ({ args: { id: uuid(), paymentId: ids.payment, reason: 'Era de otro cliente' } }),
    // La caja de hoy ya está abierta: se cierra y se abre la del día siguiente.
    'cash.open': () => ({
      args: { id: uuid(), openingFundCents: 0 },
      before: async (call, clock) => {
        await closeCash(call);
        clock.advance(24 * 60);
      },
    }),
    'cash.withdraw': () => ({ args: { id: uuid(), amountCents: 100, reason: 'Agua' } }),
    'cash.voidWithdrawal': () => ({ args: { id: uuid(), withdrawalId: ids.withdrawal, reason: 'Era otro monto' } }),
    'cash.close': () => ({ args: { id: uuid(), countedCashCents: 0 } }),
    'cash.reopen': () => ({ args: { id: uuid(), sessionId: ids.cashSession, reason: 'Se volvió a contar' }, before: closeCash }),
    'printer.update': () => ({ args: { printerName: PRINTER, ticketWidthMm: 58 } }),
  };
}

// Pedidos válidos de las consultas y de las funciones que no guardan nada en la base.
function readRequests({ ids }) {
  const today = { mode: 'day', date: '2026-11-15' };
  return {
    'products.get': { id: ids.product },
    'inventory.get': { id: ids.product },
    'inventory.kardex': { itemId: ids.product },
    'sales.get': { id: ids.saleToVoid },
    'customers.get': { id: ids.customer },
    'customers.history': { customerId: ids.customer },
    'credit.payment': { id: ids.payment },
    'cash.get': { id: ids.cashSession },
    'reports.get': { key: 'ventas', period: today },
    'reports.download': { key: 'ventas', format: 'xlsx', period: today },
    'tickets.print': { saleId: ids.saleToVoid, whenConfigured: true },
    'cloud.connect': { clientId: 'cliente', clientSecret: 'secreto', publicKeyPem: 'clave' },
    'cloud.setRateLimit': { kbPerSecond: 100 },
  };
}

// Nombres de las funciones que guardan algo cuando se aceptan.
export function writeNames(shop) {
  return new Set(Object.keys(writeRequests(shop)));
}

// Pedido válido para la función: datos nuevos en cada llamada, para que ningún id se repita entre pedidos.
export function request(shop, name) {
  const write = writeRequests(shop)[name];
  if (write) return write();
  const args = readRequests(shop)[name] ?? {};
  // El ticket de prueba necesita una impresora elegida.
  if (name === 'printer.test') return { args, before: (call) => call('printer.update', { printerName: PRINTER, ticketWidthMm: 58 }) };
  return { args };
}
