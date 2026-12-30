// Fase 14: datos de demostración para las capturas del manual. Productos de veterinaria, clientes inventados y cinco
// semanas de ventas que terminan hoy, armados con la API de la app y un reloj que avanza día por día.
import crypto from 'node:crypto';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate } from '../../src/main/db/migrate.js';
import { localDayStart } from '../../src/renderer/js/shared/dates.js';
import { formatDate } from '../../src/renderer/js/shared/format.js';
import { runSetup } from '../../src/main/auth/sessions.js';
import { openApi, saleTotal } from '../prueba-carga/comun.js';
import { PASSWORDS } from '../../test/e2e/helpers.js';

const DEMO_USER_PASSWORD = 'clave-demo-123';
export const DEMO_BRANCH = 'Principal';
const HISTORY_DAYS = 35;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
// Horas del día en que se puede armar la base: la caja abre a las 7:30 y las escenas cierran caja y cobran con la hora real.
const OPENS_AT = 7.5;
const EARLIEST_RUN = 9;
const LATEST_RUN = 23.5;

// Mes de los reportes "Por mes": el de hace 15 días, para que tenga al menos dos semanas de datos.
export const reportMonth = (now = new Date()) => formatDate(new Date(now.getTime() - 15 * DAY_MS)).slice(0, 7);

// Las ventas de hoy necesitan la caja abierta desde temprano y el resto del día para las escenas.
export function demoClockProblem(now = new Date()) {
  const minute = Math.floor((now.getTime() - localDayStart(formatDate(now)).getTime()) / MINUTE_MS);
  const clock = `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;
  if (minute < EARLIEST_RUN * 60) return `Son las ${clock}: las capturas se generan desde las 9:00, con ventas de hoy.`;
  if (minute > LATEST_RUN * 60)
    return `Son las ${clock}: el día termina antes de que acaben las capturas. Correrlo mañana después de las 9:00.`;
  return null;
}

// Generador con semilla (mulberry32): con la misma fecha y hora salen los mismos datos.
function random(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { next, int, pick: (list) => list[int(0, list.length - 1)] };
}

// Equipo de ordeño queda sin productos, para ver una categoría vacía.
const CATEGORIES = ['Medicinas', 'Vacunas', 'Antiparasitarios', 'Alimentos', 'Higiene', 'Accesorios', 'Equipo de ordeño'];
const UNITS = ['pastilla', 'frasco', 'dosis', 'libra', 'unidad', 'pipeta'];

// stock: lo que entra el primer día, en la unidad base. expiry: días desde hoy en que vence el lote (negativo, ya vencido).
// bulk: unidad de venta más grande, con su nombre, cuántas unidades base trae y su precio. sells: qué tanto se vende (0, nunca en el mes).
export const DEMO_PRODUCTS = [
  {
    code: 'MED-001',
    name: 'Meloxicam 15 mg',
    category: 'Medicinas',
    unit: 'pastilla',
    price: 1500,
    cost: 800,
    stock: 300,
    expiry: 240,
    bulk: ['Caja de 30 pastillas', 30, 40000],
    sells: 3,
  },
  {
    code: 'MED-002',
    name: 'Amoxicilina 500 mg',
    category: 'Medicinas',
    unit: 'pastilla',
    price: 1200,
    cost: 600,
    stock: 200,
    expiry: 12,
    sells: 2,
  },
  {
    code: 'MED-003',
    name: 'Enrofloxacina 10 % 100 ml',
    category: 'Medicinas',
    unit: 'frasco',
    price: 32000,
    cost: 21000,
    stock: 12,
    expiry: 300,
    sells: 1,
  },
  {
    code: 'MED-004',
    name: 'Oxitetraciclina LA 100 ml',
    category: 'Medicinas',
    unit: 'frasco',
    price: 26500,
    cost: 17500,
    stock: 40,
    expiry: 45,
    sells: 1,
  },
  {
    code: 'MED-005',
    name: 'Complejo B inyectable 100 ml',
    category: 'Medicinas',
    unit: 'frasco',
    price: 18000,
    cost: 11000,
    stock: 4,
    expiry: 200,
    sells: 1,
  },
  {
    code: 'VAC-001',
    name: 'Vacuna antirrábica',
    category: 'Vacunas',
    unit: 'dosis',
    price: 15000,
    cost: 8500,
    stock: 60,
    expiry: 70,
    sells: 2,
  },
  {
    code: 'VAC-002',
    name: 'Vacuna séxtuple canina',
    category: 'Vacunas',
    unit: 'dosis',
    price: 35000,
    cost: 22000,
    stock: 25,
    expiry: -3,
    sells: 1,
  },
  {
    code: 'VAC-003',
    name: 'Vacuna triple bovina 50 dosis',
    category: 'Vacunas',
    unit: 'frasco',
    price: 95000,
    cost: 68000,
    stock: 3,
    expiry: 150,
    sells: 0,
  },
  {
    code: 'ANT-001',
    name: 'Ivermectina 1 % 50 ml',
    category: 'Antiparasitarios',
    unit: 'frasco',
    price: 17500,
    cost: 10500,
    stock: 30,
    expiry: 365,
    sells: 2,
  },
  {
    code: 'ANT-002',
    name: 'Albendazol 10 % 1 litro',
    category: 'Antiparasitarios',
    unit: 'frasco',
    price: 42000,
    cost: 29000,
    stock: 10,
    expiry: 400,
    sells: 1,
  },
  {
    code: 'ANT-003',
    name: 'Pipeta antipulgas perro mediano',
    category: 'Antiparasitarios',
    unit: 'pipeta',
    price: 22000,
    cost: 14000,
    stock: 6,
    expiry: 25,
    sells: 2,
  },
  {
    code: 'ANT-004',
    name: 'Desparasitante para perro 10 kg',
    category: 'Antiparasitarios',
    unit: 'pastilla',
    price: 9500,
    cost: 5500,
    stock: 60,
    expiry: 500,
    sells: 2,
  },
  {
    code: 'ALI-001',
    name: 'Concentrado para perro adulto',
    category: 'Alimentos',
    unit: 'libra',
    price: 3200,
    cost: 2300,
    stock: 400,
    fraction: true,
    bulk: ['Saco de 40 libras', 40, 115000],
    sells: 4,
  },
  {
    code: 'ALI-002',
    name: 'Concentrado para ganado lechero',
    category: 'Alimentos',
    unit: 'libra',
    price: 1100,
    cost: 800,
    stock: 1000,
    fraction: true,
    bulk: ['Saco de 100 libras', 100, 95000],
    sells: 4,
  },
  {
    code: 'ALI-003',
    name: 'Alimento para pollo de engorde',
    category: 'Alimentos',
    unit: 'libra',
    price: 1250,
    cost: 900,
    stock: 500,
    fraction: true,
    bulk: ['Saco de 100 libras', 100, 110000],
    sells: 3,
  },
  {
    code: 'ALI-004',
    name: 'Concentrado para gato',
    category: 'Alimentos',
    unit: 'libra',
    price: 4500,
    cost: 3200,
    stock: 60,
    fraction: true,
    sells: 2,
  },
  {
    code: 'ALI-005',
    name: 'Sal mineral para ganado',
    category: 'Alimentos',
    unit: 'libra',
    price: 900,
    cost: 600,
    stock: 300,
    fraction: true,
    bulk: ['Saco de 50 libras', 50, 40000],
    sells: 2,
  },
  {
    code: 'HIG-001',
    name: 'Shampoo antipulgas 500 ml',
    category: 'Higiene',
    unit: 'frasco',
    price: 16500,
    cost: 10000,
    stock: 18,
    sells: 1,
  },
  { code: 'HIG-002', name: 'Jabón medicado para perro', category: 'Higiene', unit: 'unidad', price: 6500, cost: 3800, stock: 2, sells: 1 },
  {
    code: 'ACC-001',
    name: 'Collar antipulgas para perro',
    category: 'Accesorios',
    unit: 'unidad',
    price: 18500,
    cost: 11000,
    stock: 15,
    sells: 1,
  },
  { code: 'ACC-002', name: 'Jeringa desechable 5 ml', category: 'Accesorios', unit: 'unidad', price: 500, cost: 200, stock: 400, sells: 3 },
  {
    code: 'ACC-003',
    name: 'Comedero de acero para perro',
    category: 'Accesorios',
    unit: 'unidad',
    price: 14000,
    cost: 8500,
    stock: 8,
    sells: 0,
  },
  { code: 'ACC-004', name: 'Correa de nailon 1.5 m', category: 'Accesorios', unit: 'unidad', price: 12000, cost: 7000, stock: 3, sells: 1 },
];

// charged: otros precios con que a veces se cobra el servicio, según el caso.
export const DEMO_SERVICES = [
  { code: 'SER-001', name: 'Consulta veterinaria', price: 20000, charged: [25000] },
  { code: 'SER-002', name: 'Vacunación a domicilio', price: 35000, charged: [45000] },
  { code: 'SER-003', name: 'Baño y corte de pelo', price: 30000, charged: [25000, 40000] },
  { code: 'SER-004', name: 'Castración de perro', price: 120000 },
  { code: 'SER-005', name: 'Curación de herida', price: 15000, charged: [10000, 25000] },
];

// Clientes inventados, con teléfonos de una serie que no se asigna. El último compra a crédito por encima de su límite.
export const DEMO_CUSTOMERS = [
  { name: 'Finca El Roble', phone: '9900-0101', limit: 2_000_000 },
  { name: 'Hacienda Los Pinos', phone: '9900-0102', limit: 1_500_000 },
  { name: 'Agropecuaria San José', phone: '9900-0103', limit: 3_000_000 },
  { name: 'Granja La Esperanza', phone: '9900-0104', limit: 800_000 },
  { name: 'Lechería El Encino', phone: '9900-0105', limit: 100_000 },
];

const WITHDRAWALS = [
  'Compra de bolsas',
  'Pago de agua para el local',
  'Compra de papel para el ticket',
  'Productos de limpieza',
  'Flete de un pedido',
  'Compra de agua purificada',
  'Pago al mensajero',
];
const RETURN_REASONS = [
  'Producto equivocado',
  'El cliente ya tenía en casa',
  'Empaque abierto',
  'Se llevó otra presentación',
  'El veterinario cambió el tratamiento',
];
const VOID_REASONS = ['Cobro repetido', 'Se registró la venta en otra caja', 'El cliente no se llevó la compra'];
const DAMAGE_NOTES = {
  frasco: 'Frasco quebrado',
  pastilla: 'Blíster roto',
  dosis: 'Se cortó la refrigeración',
  pipeta: 'Empaque roto',
  unidad: 'Llegó dañado',
};

// Arma la base de demostración en file, con ventas de hoy hasta un par de minutos antes de now.
// Sin todayCash, la caja de hoy queda sin abrir y no hay ventas de hoy.
export async function seedDemo(file, { now: realNow = new Date(), todayCash = true } = {}) {
  const problem = demoClockProblem(realNow);
  if (problem) throw new Error(problem);
  const rnd = random(20261230);
  const today = formatDate(realNow);
  const todayStart = localDayStart(today).getTime();
  let time = todayStart - HISTORY_DAYS * DAY_MS + 8 * HOUR_MS;
  const now = () => new Date(time);
  const minutes = (min, max) => rnd.int(min, max) * MINUTE_MS;
  const db = openDatabase(file);
  try {
    migrate(db);
    await runSetup(
      db,
      {
        branchName: DEMO_BRANCH,
        superadminUsername: 'moises',
        superadminPassword: PASSWORDS.moises,
        adminPassword: PASSWORDS.administrador,
        cashierPassword: PASSWORDS.cajero,
      },
      { now },
    );
    db.prepare('UPDATE users SET must_change_password = 0').run();
    const { sessions, call } = openApi(db, now, 'demo');
    const as = async (username) => sessions.login({ username, password: PASSWORDS[username] ?? DEMO_USER_PASSWORD });
    await as('administrador');
    call('settings.update', { ...call('settings.branch'), fixedFundCents: 100_000, minQuantityMilli: 5000 });
    for (const [fullName, username, role] of [
      ['Laura Mejía', 'lmejia', 'cajero'],
      ['Carlos Reyes', 'creyes', 'cajero'],
      ['Ana Torres', 'atorres', 'administrador'],
    ]) {
      await call('users.create', { fullName, username, role, password: DEMO_USER_PASSWORD });
    }
    db.prepare("UPDATE users SET must_change_password = 0 WHERE role <> 'superadmin'").run();
    const inactive = db.prepare("SELECT id FROM users WHERE username = 'creyes'").pluck().get();
    call('users.setActive', { id: inactive, active: false });

    const categories = Object.fromEntries(CATEGORIES.map((name) => [name, call('categories.create', { name }).id]));
    const units = Object.fromEntries(UNITS.map((name) => [name, call('units.create', { name }).id]));
    const products = DEMO_PRODUCTS.map((p) => {
      const created = call('products.create', {
        code: p.code,
        name: p.name,
        categoryId: categories[p.category],
        unitId: units[p.unit],
        allowsFraction: Boolean(p.fraction),
        tracksExpiry: p.expiry !== undefined,
        costCents: p.cost,
        priceCents: p.price,
      });
      const forms = [{ id: null, factor: 1000, price: p.price }];
      if (p.bulk) {
        const [name, factor, price] = p.bulk;
        const saved = call('saleUnits.create', { itemId: created.id, name, factorMilli: factor * 1000, priceCents: price });
        forms.push({ id: saved.saleUnits.at(-1).id, factor: factor * 1000, price });
      }
      return { ...p, id: created.id, forms, left: p.stock * 1000 };
    });
    const product = (code) => products.find((p) => p.code === code);
    const services = DEMO_SERVICES.map((s) => ({ ...s, ...call('services.create', { code: s.code, name: s.name, priceCents: s.price }) }));
    const customers = DEMO_CUSTOMERS.map((c) => ({
      ...c,
      ...call('customers.create', { name: c.name, phone: c.phone, creditLimitCents: c.limit }),
    }));
    const customer = (name) => customers.find((c) => c.name === name);

    // Primera entrada: un lote por producto, con su vencimiento contado desde hoy.
    const lines = products.map((p) => ({
      id: crypto.randomUUID(),
      itemId: p.id,
      saleUnitId: null,
      quantityMilli: p.left,
      unitCostCents: p.cost,
      expiresOn: p.expiry === undefined ? null : formatDate(new Date(todayStart + p.expiry * DAY_MS)),
    }));
    for (let i = 0; i < lines.length; i += 20) call('inventory.entries', { lines: lines.slice(i, i + 20) });

    const ids = () => ({
      products: Object.fromEntries(products.map((p) => [p.code, p.id])),
      customers: Object.fromEntries(customers.map((c) => [c.name, c.id])),
    });
    const sold = products.filter((p) => p.sells > 0);
    const weighted = sold.flatMap((p) => Array(p.sells).fill(p));

    // Una venta de 1 a 3 líneas. Nunca deja un producto en cero: los agotados salen del ajuste final.
    function sale({ creditTo = null, mixed = false, discount = false, forced = null } = {}) {
      const items = [];
      const chosen = forced ?? Array.from({ length: rnd.int(1, 3) }, () => (rnd.next() < 0.18 ? rnd.pick(services) : rnd.pick(weighted)));
      // Una entrada [producto, forma, cantidad] fija la unidad y la cantidad.
      for (const entry of chosen) {
        const [item, fixedForm, fixedQty] = Array.isArray(entry) ? entry : [entry];
        if (items.some((l) => l.itemId === item.id)) continue;
        if (!item.forms) {
          const price = !forced && item.charged && rnd.next() < 0.25 ? rnd.pick(item.charged) : item.price;
          items.push({ itemId: item.id, saleUnitId: null, quantityMilli: 1000, priceCents: price, discount: null });
          continue;
        }
        const form =
          fixedForm !== undefined ? item.forms[fixedForm] : item.forms.length > 1 && rnd.next() < 0.3 ? item.forms[1] : item.forms[0];
        const qty = fixedQty ?? (form.factor > 1000 ? 1000 : item.fraction ? rnd.int(2, 20) * 500 : rnd.int(1, 2) * 1000);
        const base = (qty * form.factor) / 1000;
        if (item.left - base < 6000) continue;
        item.left -= base;
        items.push({ itemId: item.id, saleUnitId: form.id, quantityMilli: qty, priceCents: form.price, discount: null });
      }
      if (items.length === 0) return null;
      // El 10 % solo sobre una línea de lempiras cerrados de a 10, para que el descuento no deje centavos.
      const discounted = discount && items.find((l) => saleTotal([l]) % 1000 === 0);
      if (discounted) discounted.discount = { kind: 'percent', value: 1000 };
      const total = saleTotal(items);
      const roll = rnd.next();
      let payments = [{ method: roll < 0.7 ? 'cash' : roll < 0.85 ? 'transfer' : 'card', amountCents: total }];
      // Pago mixto: billetes de 100 en efectivo y el resto por transferencia o tarjeta. mixed puede fijar el otro método.
      const cash = Math.floor((total * 0.8) / 10_000) * 10_000;
      if (mixed && cash > 0) {
        payments = [
          { method: 'cash', amountCents: cash },
          { method: mixed === true ? (rnd.next() < 0.6 ? 'transfer' : 'card') : mixed, amountCents: total - cash },
        ];
      }
      let credit = null;
      if (creditTo) {
        const paid = Math.floor(total / 3 / 5000) * 5000;
        payments = paid > 0 ? [{ method: 'cash', amountCents: paid }] : [];
        const balance = call('customers.get', { id: creditTo.id }).balanceCents;
        credit = { customerId: creditTo.id, overLimitAccepted: balance + total - paid > creditTo.limit };
      }
      return call('sales.create', {
        id: crypto.randomUUID(),
        lines: items,
        totalDiscount: null,
        payments,
        cashReceivedCents: null,
        credit,
      }).sale;
    }

    const big = () => Array.from({ length: 3 }, () => rnd.pick(products.filter((p) => p.fraction)));
    const saleTime = (s) => new Date(s.createdAt).getTime();

    // Días abiertos (domingo cerrado). La salida anulada cae el primer día abierto del mes de los reportes "Por mes",
    // que los ordenan por fecha: así queda arriba en Salidas de caja.
    const openDays = [];
    for (let d = HISTORY_DAYS; d >= 1; d--) {
      const start = todayStart - d * DAY_MS + 8 * HOUR_MS;
      if (new Date(start).getUTCDay() !== 0) openDays.push({ d, start });
    }
    const voidedWithdrawalDay = openDays.find(({ start }) => formatDate(new Date(start)).startsWith(reportMonth(realNow))).d;

    for (const { d, start } of openDays) {
      time = start - minutes(5, 25);
      const closeAt = start + 10 * HOUR_MS + minutes(0, 25);
      await as(rnd.next() < 0.7 ? 'cajero' : 'lmejia');
      call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });
      // Los lunes entra mercadería de lo que bajó de la mitad. Lo que ya empezó con poco se queda así.
      if (new Date(start).getUTCDay() === 1) {
        time = start + minutes(10, 40);
        const restock = products
          .filter((p) => p.stock > 10 && p.left < p.stock * 500)
          .map((p) => {
            const quantityMilli = p.stock * 1000 - p.left;
            p.left += quantityMilli;
            const expiresOn = p.expiry === undefined ? null : formatDate(new Date(todayStart + (Math.max(p.expiry, 0) + 180) * DAY_MS));
            return { id: crypto.randomUUID(), itemId: p.id, saleUnitId: null, quantityMilli, unitCostCents: p.cost, expiresOn };
          });
        if (restock.length) call('inventory.entries', { lines: restock });
      }
      const count = rnd.int(9, 16);
      const step = Math.floor((9 * HOUR_MS) / count);
      const daySales = [];
      for (let i = 0; i < count; i++) {
        time = start + i * step + minutes(3, Math.floor(step / MINUTE_MS) - 3);
        const credit = rnd.next() < 0.1 ? rnd.pick(customers.slice(0, 4)) : null;
        const s = sale({
          creditTo: credit,
          mixed: !credit && rnd.next() < 0.12,
          discount: rnd.next() < 0.08,
          forced: credit ? big() : null,
        });
        if (s) daySales.push(s);
      }
      if (d % 5 === 0) {
        time = start + minutes(60, 500);
        const c = rnd.pick(customers.slice(0, 4));
        const balance = call('customers.get', { id: c.id }).balanceCents;
        if (balance > 0) {
          const amount = Math.max(10_000, Math.round((balance * 0.3) / 10_000) * 10_000);
          call('credit.pay', {
            id: crypto.randomUUID(),
            customerId: c.id,
            payments: [{ method: rnd.next() < 0.7 ? 'cash' : 'transfer', amountCents: Math.min(amount, balance) }],
            cashReceivedCents: null,
          });
        }
      }
      if (d % 4 === 1) {
        const s = daySales.find((x) => x.lines.some((l) => l.kind === 'product') && !x.customerId);
        if (s) {
          time = Math.min(saleTime(s) + minutes(20, 120), closeAt - 10 * MINUTE_MS);
          const line = s.lines.find((l) => l.kind === 'product');
          call('sales.return', {
            id: crypto.randomUUID(),
            saleId: s.id,
            reason: rnd.pick(RETURN_REASONS),
            lines: [{ saleLineId: line.id, quantityMilli: line.qtyMilli }],
          });
        }
      }
      if (d % 6 === 2 && daySales.length > 2) {
        const s = daySales.at(-2);
        time = saleTime(s) + minutes(3, 15);
        call('sales.void', { id: crypto.randomUUID(), saleId: s.id, reason: rnd.pick(VOID_REASONS) });
      }
      time = start + minutes(60, 520);
      const withdrawal = crypto.randomUUID();
      call('cash.withdraw', { id: withdrawal, amountCents: rnd.int(5, 40) * 1000, reason: rnd.pick(WITHDRAWALS) });
      if (d === voidedWithdrawalDay) {
        time += minutes(5, 20);
        call('cash.voidWithdrawal', { id: crypto.randomUUID(), withdrawalId: withdrawal, reason: 'Monto equivocado' });
        call('cash.withdraw', { id: crypto.randomUUID(), amountCents: 15_000, reason: 'Compra de bolsas' });
      }
      if (d % 5 === 0) {
        time = start + minutes(30, 400);
        await as('administrador');
        const p = rnd.pick(products.filter((x) => x.left > 20_000 && !x.fraction));
        const reason = rnd.pick(['damaged', 'lost']);
        call('inventory.adjust', {
          id: crypto.randomUUID(),
          itemId: p.id,
          reason,
          direction: 'out',
          quantityMilli: 1000,
          lotId: null,
          expiresOn: null,
          note: reason === 'damaged' ? DAMAGE_NOTES[p.unit] : null,
        });
        p.left -= 1000;
        await as('cajero');
      }
      time = closeAt;
      const { session } = call('cash.status');
      // Algunos días el efectivo contado no cuadra por poco.
      const diff = d % 6 === 3 ? -5000 : d % 11 === 4 ? 2000 : 0;
      call('cash.close', { id: crypto.randomUUID(), countedCashCents: session.summary.expectedCashCents + diff });
    }

    // Conteo de la semana pasada y lo que se dañó con la lluvia.
    time = todayStart - 2 * DAY_MS + 19 * HOUR_MS + minutes(0, 40);
    await as('administrador');
    const soap = product('HIG-002');
    call('inventory.adjust', {
      id: crypto.randomUUID(),
      itemId: soap.id,
      reason: 'count',
      direction: 'out',
      quantityMilli: soap.left,
      lotId: null,
      expiresOn: null,
      note: 'No se encontró en el estante',
    });
    soap.left = 0;
    const feed = product('ALI-002');
    time += minutes(5, 15);
    call('inventory.adjust', {
      id: crypto.randomUUID(),
      itemId: feed.id,
      reason: 'damaged',
      direction: 'out',
      quantityMilli: 100_000,
      lotId: null,
      expiresOn: null,
      note: 'Se mojó un saco',
    });
    feed.left -= 100_000;

    if (!todayCash) {
      db.pragma('wal_checkpoint(TRUNCATE)');
      return ids();
    }
    // Hoy: la caja abierta desde las 7:30 y las ventas hasta un par de minutos antes de now. Lo último que se registra
    // (la anulación y la salida) también queda antes de now.
    const opensAt = todayStart + OPENS_AT * HOUR_MS;
    const last = realNow.getTime() - 2 * MINUTE_MS;
    time = opensAt;
    await as('cajero');
    call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });
    const plan = [
      {},
      {
        discount: true,
        mixed: 'transfer',
        forced: [[product('MED-001'), 0, 10_000], [product('ALI-001'), 1, 1000], services.find((s) => s.code === 'SER-001')],
      },
      {},
      { creditTo: customer('Hacienda Los Pinos'), forced: big() },
      {},
      { mixed: true },
      {},
      { creditTo: customer('Lechería El Encino'), forced: [[product('ALI-002'), 1, 2000]] },
      {},
    ];
    const first = Math.max(opensAt + 20 * MINUTE_MS, last - 5 * HOUR_MS);
    const step = Math.floor((last - first) / (plan.length + 1));
    const todays = [];
    let mixed = null;
    for (const [i, options] of plan.entries()) {
      time = first + i * step + rnd.int(0, Math.floor(step * 0.6));
      const s = sale(options);
      if (s) todays.push(s);
      if (options.discount) mixed = s;
    }
    time = Math.min(saleTime(todays[2]) + minutes(4, 12), last - MINUTE_MS);
    call('sales.void', { id: crypto.randomUUID(), saleId: todays[2].id, reason: 'Se cobró dos veces' });
    time = last;
    call('cash.withdraw', { id: crypto.randomUUID(), amountCents: 12_000, reason: 'Compra de bolsas' });
    db.pragma('wal_checkpoint(TRUNCATE)');
    return { ...ids(), mixedSale: { id: mixed.id, code: mixed.code } };
  } finally {
    db.close();
  }
}
