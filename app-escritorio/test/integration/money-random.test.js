// Fase 13, dinero y cantidades: miles de operaciones al azar (ventas con fracciones, formas de venta, descuentos, pagos
// mixtos y crédito; devoluciones, anulaciones, abonos y salidas de caja) contra un modelo propio de la prueba, que lleva
// la cuenta aparte. Al final de cada día y al terminar, la caja, los saldos, la existencia y los reportes cuadran al
// centavo y a la milésima con el modelo. VETCASTRO_SEMILLA repite una corrida que falló; VETCASTRO_OPERACIONES la alarga.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, openCashToday, preparedDb } from './helpers.js';
import { CREDIT_OVER_LIMIT } from '../../src/renderer/js/shared/credit.js';

const SEEDS = process.env.VETCASTRO_SEMILLA ? [Number(process.env.VETCASTRO_SEMILLA)] : [1303, 2026, 77];
const OPERATIONS = Number(process.env.VETCASTRO_OPERACIONES ?? 1200);
const OPS_PER_DAY = 150;
const METHODS = ['cash', 'transfer', 'card'];

// Generador con semilla (mulberry32): la misma semilla da la misma corrida.
function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { chance: (p) => next() < p, int, pick: (list) => list[int(0, list.length - 1)] };
}

// Redondeo del modelo, escrito aparte del de la app: cociente y resto, la mitad hacia arriba.
function round(numerator, denominator) {
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const q = n / d;
  return Number(2n * (n % d) >= d ? q + 1n : q);
}

// Reparte cents en n partes positivas (n ≤ cents).
function split(r, cents, n) {
  const cuts = new Set();
  while (cuts.size < n - 1) cuts.add(r.int(1, cents - 1));
  const points = [0, ...[...cuts].sort((a, b) => a - b), cents];
  return points.slice(1).map((p, i) => p - points[i]);
}

function paymentsFor(r, cents) {
  if (cents === 0) return [];
  const methods = METHODS.filter(() => r.chance(0.5));
  if (methods.length === 0) methods.push(r.pick(METHODS));
  const used = methods.slice(0, Math.min(methods.length, cents));
  return split(r, cents, used.length).map((amountCents, i) => ({ method: used[i], amountCents }));
}

const cashOf = (payments) => payments.find((p) => p.method === 'cash')?.amountCents ?? 0;

// Cuentas de una venta según el modelo: { problem } si la app tiene que rechazarla, o el detalle esperado. Como la app,
// primero revisa la cantidad de cada línea y después los importes y descuentos.
function expectedSale(lines, totalDiscount) {
  const imprecise = lines.findIndex((l) => (BigInt(l.quantityMilli) * BigInt(l.factorMilli)) % 1000n !== 0n);
  if (imprecise >= 0) return { problem: `lines.${imprecise}.quantityMilli` };
  const out = [];
  for (const [i, l] of lines.entries()) {
    const gross = round(BigInt(l.priceCents) * BigInt(l.quantityMilli), 1000);
    if (gross === 0) return { problem: `lines.${i}.quantityMilli` };
    let discount = 0;
    if (l.discount?.kind === 'percent') discount = round(BigInt(gross) * BigInt(l.discount.value), 10_000);
    if (l.discount?.kind === 'amount') {
      if (l.discount.value > gross) return { problem: `lines.${i}.discount` };
      discount = l.discount.value;
    }
    out.push({ gross, discount, after: gross - discount, base: (l.quantityMilli * l.factorMilli) / 1000 });
  }
  const base = out.reduce((s, l) => s + l.after, 0);
  let total = 0;
  if (totalDiscount?.kind === 'percent') total = round(BigInt(base) * BigInt(totalDiscount.value), 10_000);
  if (totalDiscount?.kind === 'amount') {
    if (totalDiscount.value > base) return { problem: 'totalDiscount' };
    total = totalDiscount.value;
  }
  return { lines: out, base, totalDiscount: total, total: base - total };
}

async function store(t, seed) {
  const r = random(seed);
  const ctx = await preparedDb(t);
  const { password } = await loginReady(ctx.sessions, 'cajero');
  const call = (name, args) => ctx.api.call(name, args);
  const ok = (name, args) => {
    const response = call(name, args);
    assert.equal(response.ok, true, `${name}: ${response.message} (semilla ${seed})`);
    return response.value;
  };
  const category = ok('categories.create', { name: 'Varios' });
  const units = ['libra', 'pastilla', 'frasco'].map((name) => ok('units.create', { name }));
  const products = [];
  for (let i = 0; i < 10; i++) {
    const allowsFraction = i % 2 === 0;
    const p = ok('products.create', {
      code: `P-${i}`,
      name: `Producto ${i}`,
      categoryId: category.id,
      unitId: units[i % 3].id,
      allowsFraction,
      tracksExpiry: false,
      costCents: r.int(1, 90_000),
      priceCents: r.int(1, 250_000),
    });
    const forms = [{ id: null, factorMilli: 1000, priceCents: p.priceCents }];
    for (const factorMilli of allowsFraction ? [r.pick([250, 333, 1500]), 100_000] : [r.pick([10_000, 12_000])]) {
      const unit = ok('saleUnits.create', { itemId: p.id, name: `Forma ${factorMilli}`, factorMilli, priceCents: r.int(1, 999_999) });
      const added = unit.saleUnits.find((u) => u.factorMilli === factorMilli);
      forms.push({ id: added.id, factorMilli, priceCents: added.priceCents });
    }
    products.push({ id: p.id, allowsFraction, forms });
  }
  const services = [0, 1, 2].map((i) => ok('services.create', { code: `S-${i}`, name: `Servicio ${i}`, priceCents: r.int(100, 90_000) }));
  const customers = [0, 1, 2, 3].map((i) =>
    ok('customers.create', { name: `Cliente ${i}`, creditLimitCents: i === 0 ? 50_000 : r.int(1_000_000, 90_000_000) }),
  );
  const model = {
    stock: new Map(products.map((p) => [p.id, 0])),
    balance: new Map(customers.map((c) => [c.id, 0])),
    limit: new Map(customers.map((c) => [c.id, c.creditLimitCents])),
    drawer: 0,
    sales: [],
    payments: [],
    soldCents: 0,
    refundedCents: 0,
    rejected: 0,
  };
  for (const p of products) {
    for (let lot = 0; lot < 2; lot++) {
      const quantityMilli = p.allowsFraction ? r.int(1, 400_000) : r.int(1, 300) * 1000;
      ok('inventory.entry', { id: crypto.randomUUID(), itemId: p.id, quantityMilli, unitCostCents: r.int(1, 90_000) });
      model.stock.set(p.id, model.stock.get(p.id) + quantityMilli);
    }
  }
  const relogin = () => ctx.sessions.login({ username: 'cajero', password });
  return { ...ctx, r, seed, call, ok, products, services, customers, model, relogin };
}

// Lo que la app rechaza no puede dejar nada guardado.
function rejected(s, response, field, note) {
  assert.equal(response.ok, false, `${note}: se esperaba un rechazo (semilla ${s.seed})`);
  if (field) assert.equal(response.field, field, `${note}: ${response.message} (semilla ${s.seed})`);
  s.model.rejected += 1;
}

function sale(s) {
  const { r, model } = s;
  const lines = [];
  for (let i = r.int(1, 6); i > 0; i--) {
    if (r.chance(0.2)) {
      const service = r.pick(s.services);
      const priceCents = r.chance(0.5) ? service.priceCents : r.int(1, 120_000);
      lines.push({ item: service, kind: 'service', saleUnitId: null, factorMilli: 1000, quantityMilli: r.int(1, 3) * 1000, priceCents });
      continue;
    }
    const p = r.pick(s.products);
    const form = r.pick(p.forms);
    let quantityMilli = p.allowsFraction ? r.pick([r.int(1, 9), r.int(1, 2500), r.int(1, 20) * 250]) : r.int(1, 4) * 1000;
    if (form.factorMilli >= 10_000) quantityMilli = p.allowsFraction ? r.int(1, 1500) : 1000;
    lines.push({
      item: p,
      kind: 'product',
      saleUnitId: form.id,
      factorMilli: form.factorMilli,
      quantityMilli,
      priceCents: form.priceCents,
    });
  }
  for (const l of lines) {
    if (r.chance(0.25))
      l.discount = r.chance(0.5) ? { kind: 'percent', value: r.int(1, 10_000) } : { kind: 'amount', value: r.int(1, 5000) };
  }
  const totalDiscount = r.chance(0.2)
    ? r.chance(0.5)
      ? { kind: 'percent', value: r.int(1, 5000) }
      : { kind: 'amount', value: r.int(1, 20_000) }
    : null;
  const expected = expectedSale(lines, totalDiscount);
  const total = expected.total ?? 1;
  const customer = r.chance(0.2) ? r.pick(s.customers) : null;
  const paid = customer ? r.int(0, total - 1) : total;
  const payments = paymentsFor(r, paid);
  const cash = cashOf(payments);
  const cashReceivedCents = cash > 0 && r.chance(0.5) ? cash + r.int(0, 50_000) : null;
  const accepted = r.chance(0.7);
  const args = {
    id: crypto.randomUUID(),
    lines: lines.map((l) => ({
      itemId: l.item.id,
      saleUnitId: l.saleUnitId,
      quantityMilli: l.quantityMilli,
      priceCents: l.priceCents,
      discount: l.discount ?? null,
    })),
    totalDiscount,
    payments,
    cashReceivedCents,
    credit: customer ? { customerId: customer.id, overLimitAccepted: accepted } : null,
  };
  const response = s.call('sales.create', args);
  if (expected.problem) return rejected(s, response, expected.problem, 'venta que no cuadra');
  const creditCents = total - paid;
  if (customer && !accepted && model.balance.get(customer.id) + creditCents > model.limit.get(customer.id)) {
    assert.equal(response.code, CREDIT_OVER_LIMIT);
    return rejected(s, response, 'customerId', 'venta que pasa el límite');
  }
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  const saved = response.value.sale;

  // El detalle guardado es el del modelo, y las partes del descuento al total suman exacto y respetan la proporción.
  assert.equal(saved.totalCents, expected.total);
  assert.equal(
    saved.subtotalCents,
    expected.lines.reduce((a, l) => a + l.gross, 0),
  );
  assert.equal(
    saved.linesDiscountCents,
    expected.lines.reduce((a, l) => a + l.discount, 0),
  );
  assert.equal(saved.totalDiscountCents, expected.totalDiscount);
  assert.equal(saved.subtotalCents - saved.linesDiscountCents - saved.totalDiscountCents, saved.totalCents);
  let shares = 0;
  for (const [i, l] of saved.lines.entries()) {
    const e = expected.lines[i];
    assert.deepEqual([l.grossCents, l.discountCents, l.baseQtyMilli], [e.gross, e.discount, e.base]);
    assert.equal(l.netCents, e.after - l.totalDiscountShareCents);
    const exact = expected.base === 0 ? 0 : (expected.totalDiscount * e.after) / expected.base;
    assert.ok(Math.abs(l.totalDiscountShareCents - exact) < 1, `parte del descuento ${l.totalDiscountShareCents} lejos de ${exact}`);
    shares += l.totalDiscountShareCents;
  }
  assert.equal(shares, expected.totalDiscount);
  assert.equal(
    saved.lines.reduce((a, l) => a + l.netCents, 0),
    saved.totalCents,
  );
  assert.equal(saved.payments.reduce((a, p) => a + p.amountCents, 0) + (saved.credit?.creditCents ?? 0), saved.totalCents);
  assert.equal(saved.changeCents, cashReceivedCents === null ? 0 : cashReceivedCents - cash);

  const shortfalls = expected.lines.map((e, i) => {
    if (lines[i].kind !== 'product') return 0;
    const id = lines[i].item.id;
    const stock = model.stock.get(id);
    const shortfall = Math.max(0, e.base - Math.max(stock, 0));
    model.stock.set(id, stock + shortfall - e.base);
    return shortfall;
  });
  if (customer) model.balance.set(customer.id, model.balance.get(customer.id) + creditCents);
  model.drawer += cash;
  model.soldCents += saved.totalCents;
  model.sales.push({
    id: saved.id,
    lines,
    shortfalls,
    cash,
    customerId: customer?.id ?? null,
    creditCents,
    refunded: new Map(),
    voided: false,
    returns: 0,
    total: saved.totalCents,
  });
}

function saleReturn(s) {
  const { r, model } = s;
  const candidates = model.sales.filter((x) => !x.voided && x.lines.some((l) => l.kind === 'product'));
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  const saved = s.ok('sales.get', { id: target.id });
  const open = saved.lines.filter((l) => l.returnableQtyMilli > 0);
  if (open.length === 0) return;
  const chosen = open.filter(() => r.chance(0.6));
  if (chosen.length === 0) chosen.push(r.pick(open));
  const asked = chosen.map((l) => {
    let qty = l.returnableQtyMilli;
    if (r.chance(0.6)) qty = l.allowsFraction ? r.int(1, l.returnableQtyMilli) : r.int(1, l.returnableQtyMilli / 1000) * 1000;
    return { line: l, qty };
  });
  const args = {
    id: crypto.randomUUID(),
    saleId: target.id,
    reason: 'Cliente devolvió',
    lines: asked.map((a) => ({ saleLineId: a.line.id, quantityMilli: a.qty })),
  };
  const response = s.call('sales.return', args);
  const tooPrecise = asked.findIndex((a) => (BigInt(a.qty) * BigInt(a.line.factorMilli)) % 1000n !== 0n);
  if (tooPrecise >= 0) return rejected(s, response, `lines.${tooPrecise}.quantityMilli`, 'devolución con más de 3 decimales');
  const cumulative = (l, q) => round(BigInt(l.netCents) * BigInt(q), l.qtyMilli);
  const refund = asked.reduce(
    (sum, a) => sum + cumulative(a.line, a.line.returnedQtyMilli + a.qty) - cumulative(a.line, a.line.returnedQtyMilli),
    0,
  );
  const openCredit = saved.credit ? saved.credit.creditCents - saved.credit.returnedCreditCents : 0;
  const creditPart = target.customerId ? Math.max(0, Math.min(refund, openCredit, model.balance.get(target.customerId))) : 0;
  if (refund - creditPart > model.drawer) return rejected(s, response, 'lines', 'devolución sin efectivo en la caja');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  const after = response.value.sale;
  assert.equal(after.returns.at(-1).refundCents, refund);
  assert.equal(after.returns.at(-1).creditCents, creditPart);
  // Lo devuelto de una línea completa es exactamente lo que se cobró por ella.
  for (const l of after.lines) {
    if (l.kind === 'product' && l.returnedQtyMilli === l.qtyMilli) {
      const refunds = after.returns.flatMap((x) => x.lines).filter((x) => x.name === l.name);
      if (after.lines.filter((x) => x.name === l.name).length === 1) {
        assert.equal(
          refunds.reduce((a, x) => a + x.refundCents, 0),
          l.netCents,
        );
      }
    }
  }
  for (const a of asked) {
    const id = a.line.itemId;
    model.stock.set(id, model.stock.get(id) + (a.qty * a.line.factorMilli) / 1000);
  }
  if (creditPart > 0) model.balance.set(target.customerId, model.balance.get(target.customerId) - creditPart);
  model.drawer -= refund - creditPart;
  model.refundedCents += refund;
  target.returns += 1;
}

function saleVoid(s) {
  const { r, model } = s;
  const candidates = model.sales.filter((x) => !x.voided && x.returns === 0);
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  const response = s.call('sales.void', { id: crypto.randomUUID(), saleId: target.id, reason: 'Cobro repetido' });
  if (target.cash > model.drawer) return rejected(s, response, null, 'anulación sin efectivo en la caja');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  target.lines.forEach((l, i) => {
    if (l.kind !== 'product') return;
    const base = (l.quantityMilli * l.factorMilli) / 1000;
    model.stock.set(l.item.id, model.stock.get(l.item.id) + base - target.shortfalls[i]);
  });
  if (target.customerId) model.balance.set(target.customerId, model.balance.get(target.customerId) - target.creditCents);
  model.drawer -= target.cash;
  model.soldCents -= target.total;
  target.voided = true;
}

function creditPayment(s) {
  const { r, model } = s;
  const owing = s.customers.filter((c) => model.balance.get(c.id) > 0);
  if (owing.length === 0) return;
  const customer = r.pick(owing);
  const balance = model.balance.get(customer.id);
  const amount = r.chance(0.1) ? balance + r.int(1, 500) : r.int(1, balance);
  const payments = paymentsFor(r, amount);
  const response = s.call('credit.pay', { id: crypto.randomUUID(), customerId: customer.id, payments, cashReceivedCents: null });
  if (amount > balance) return rejected(s, response, 'payments', 'abono que pasa el saldo');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  model.balance.set(customer.id, balance - amount);
  model.drawer += cashOf(payments);
  model.payments.push({ id: response.value.payment.id, customerId: customer.id, amount, cash: cashOf(payments), voided: false });
}

function creditPaymentVoid(s) {
  const { r, model } = s;
  const candidates = model.payments.filter((p) => !p.voided);
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  const response = s.call('credit.voidPayment', { id: crypto.randomUUID(), paymentId: target.id, reason: 'Abono repetido' });
  if (target.cash > model.drawer) return rejected(s, response, null, 'anulación de abono sin efectivo');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  model.balance.set(target.customerId, model.balance.get(target.customerId) + target.amount);
  model.drawer -= target.cash;
  target.voided = true;
}

function withdrawal(s) {
  const { r, model } = s;
  const amount = r.chance(0.15) ? model.drawer + r.int(1, 1000) : r.int(1, Math.max(1, Math.floor(model.drawer / 4)));
  const response = s.call('cash.withdraw', { id: crypto.randomUUID(), amountCents: amount, reason: 'Compra de bolsas' });
  if (amount > model.drawer) return rejected(s, response, 'amountCents', 'salida que pasa el efectivo');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  model.drawer -= amount;
}

// La caja, los saldos y la existencia de la app, comparados con el modelo.
function check(s, when) {
  const { model } = s;
  const { session } = s.ok('cash.status');
  assert.equal(session.summary.expectedCashCents, model.drawer, `efectivo esperado ${when} (semilla ${s.seed})`);
  for (const c of s.customers) {
    assert.equal(s.ok('customers.get', { id: c.id }).balanceCents, model.balance.get(c.id), `saldo de ${c.name} ${when}`);
  }
  for (const p of s.products) {
    assert.equal(s.ok('inventory.get', { id: p.id }).stockMilli, model.stock.get(p.id), `existencia del producto ${p.id} ${when}`);
  }
}

function nextDay(s) {
  const { model } = s;
  check(s, 'al cerrar el día');
  s.ok('cash.close', { id: crypto.randomUUID(), countedCashCents: model.drawer });
  s.clock.advance(24 * 60 - (s.clock.now().getUTCHours() * 60 + s.clock.now().getUTCMinutes() - 15 * 60));
  return s.relogin().then(() => {
    openCashToday(s.api, model.drawer);
  });
}

const OPERATION_WEIGHTS = [
  [sale, 60],
  [saleReturn, 12],
  [saleVoid, 8],
  [creditPayment, 10],
  [creditPaymentVoid, 4],
  [withdrawal, 6],
];

for (const seed of SEEDS) {
  test(`dinero y cantidades al azar cuadran al centavo y a la milésima (semilla ${seed})`, async (t) => {
    const s = await store(t, seed);
    const firstDay = s.clock.now();
    openCashToday(s.api, 0);
    const totalWeight = OPERATION_WEIGHTS.reduce((a, [, w]) => a + w, 0);
    for (let i = 1; i <= OPERATIONS; i++) {
      let roll = s.r.int(1, totalWeight);
      const [run] = OPERATION_WEIGHTS.find(([, w]) => (roll -= w) <= 0);
      run(s);
      s.clock.advance(1);
      if (i % OPS_PER_DAY === 0) await nextDay(s);
    }
    check(s, 'al final');
    assert.ok(s.model.rejected > 0, 'la corrida tiene que probar también datos que la app rechaza');

    // Los reportes del periodo completo dan lo mismo que el modelo.
    const from = firstDay.toISOString().slice(0, 10);
    const to = s.clock.now().toISOString().slice(0, 10);
    const report = s.ok('reports.get', { key: 'ventas', period: { mode: 'range', from, to } });
    const value = (label) => report.summary.find((x) => x.label === label).value;
    assert.equal(value('Total vendido'), s.model.soldCents);
    assert.equal(value('Devoluciones'), s.model.refundedCents);
    const products = report.sections.find((x) => x.key === 'products');
    assert.equal(
      products.rows.reduce((a, x) => a + x.netCents, 0),
      products.totals.values.netCents,
    );
    const owed = s.ok('reports.get', { key: 'cuentas-por-cobrar', period: { mode: 'range', from, to } });
    assert.equal(
      owed.sections[0].totals.values.closingCents,
      [...s.model.balance.values()].reduce((a, b) => a + b, 0),
    );
  });
}
