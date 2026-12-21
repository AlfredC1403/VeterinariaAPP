// Fase 13: miles de operaciones al azar contra un modelo propio; caja, saldos, existencia y reportes cuadran al centavo
// y a la milésima. VETCASTRO_SEMILLA repite una corrida que falló; VETCASTRO_OPERACIONES la alarga.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, openCashToday, preparedDb } from './helpers.js';
import { CREDIT_OVER_LIMIT, NOTHING_ON_CREDIT } from '../../src/renderer/js/shared/credit.js';
import { DEFAULT_TIME_ZONE, formatMoney, todayLocal } from '../../src/renderer/js/shared/format.js';

function envInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} tiene que ser un entero de 0 o más, no "${raw}".`);
  return value;
}

const SEED = envInteger('VETCASTRO_SEMILLA', null);
const SEEDS = SEED === null ? [1303, 2026, 77] : [SEED];
const OPERATIONS = envInteger('VETCASTRO_OPERACIONES', 1200);
const OPS_PER_DAY = 150;
// 9:00 en Tegucigalpa, en minutos UTC desde la medianoche.
const DAY_START_MINUTES = 15 * 60;
const METHODS = ['cash', 'transfer', 'card'];
const EDGE = 0.1;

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

// Efectivo recibido: a veces de más, para que haya cambio.
const receivedFor = (r, cash) => (cash > 0 && r.chance(0.5) ? cash + r.int(0, 50_000) : null);

// Parte de cada línea en el descuento al total: el piso de la proporción, y lo que falta va de a un centavo a las
// líneas con mayor resto; con el mismo resto, primero la de más arriba.
function totalDiscountShares(amounts, discount) {
  const base = BigInt(amounts.reduce((a, b) => a + b, 0));
  if (discount === 0 || base === 0n) return amounts.map(() => 0);
  const exact = amounts.map((a) => BigInt(discount) * BigInt(a));
  const shares = exact.map((e) => Number(e / base));
  const order = exact.map((e, i) => ({ rest: e % base, i })).sort((x, y) => (y.rest === x.rest ? x.i - y.i : y.rest > x.rest ? 1 : -1));
  const missing = discount - shares.reduce((a, b) => a + b, 0);
  for (const { i } of order.slice(0, missing)) shares[i] += 1;
  return shares;
}

// Cuentas de una venta según el modelo: { problem } si la app tiene que rechazarla, o el detalle esperado. Como la app,
// primero revisa la cantidad de cada línea y después los importes y descuentos.
function expectedSale(lines, totalDiscount) {
  const imprecise = lines.findIndex((l) => (BigInt(l.quantityMilli) * BigInt(l.factorMilli)) % 1000n !== 0n);
  if (imprecise >= 0) return { problem: `lines.${imprecise}.quantityMilli` };
  const out = [];
  for (const [i, l] of lines.entries()) {
    const gross = round(BigInt(l.priceCents) * BigInt(l.quantityMilli), 1000);
    if (gross === 0) return { problem: `lines.${i}.quantityMilli` };
    let discountCents = 0;
    if (l.discount?.kind === 'percent') discountCents = round(BigInt(gross) * BigInt(l.discount.value), 10_000);
    if (l.discount?.kind === 'amount') {
      if (l.discount.value > gross) return { problem: `lines.${i}.discount` };
      discountCents = l.discount.value;
    }
    out.push({ gross, discountCents, after: gross - discountCents, base: (l.quantityMilli * l.factorMilli) / 1000 });
  }
  const base = out.reduce((s, l) => s + l.after, 0);
  let total = 0;
  if (totalDiscount?.kind === 'percent') total = round(BigInt(base) * BigInt(totalDiscount.value), 10_000);
  if (totalDiscount?.kind === 'amount') {
    if (totalDiscount.value > base) return { problem: 'totalDiscount' };
    total = totalDiscount.value;
  }
  const shares = totalDiscountShares(
    out.map((l) => l.after),
    total,
  );
  out.forEach((l, i) => Object.assign(l, { share: shares[i], net: l.after - shares[i] }));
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
    drawer: 0,
    day: 0,
    sales: [],
    payments: [],
    withdrawals: [],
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

// Lo que la app rechaza no puede dejar nada guardado. expected: { field, code, message } (message, el inicio del aviso).
function rejected(s, response, expected, note) {
  const why = `${note}: ${response.message} (semilla ${s.seed})`;
  assert.equal(response.ok, false, `${note}: se esperaba un rechazo (semilla ${s.seed})`);
  if (expected.field !== undefined) assert.equal(response.field, expected.field, why);
  if (expected.code !== undefined) assert.equal(response.code, expected.code, why);
  if (expected.message !== undefined) assert.ok(response.message.startsWith(expected.message), why);
  s.model.rejected += 1;
}

// Salida de caja que el modelo ya sabe que pasa.
function withdraw(s, amount) {
  const id = crypto.randomUUID();
  s.ok('cash.withdraw', { id, amountCents: amount, reason: 'Compra de bolsas' });
  s.model.drawer -= amount;
  s.model.withdrawals.push({ id, amount, day: s.model.day, voided: false });
}

// Deja en la caja justo lo que va a salir, para probar la salida que la vacía.
function emptyDrawerTo(s, cents) {
  if (cents > 0 && cents < s.model.drawer && s.r.chance(EDGE)) withdraw(s, s.model.drawer - cents);
}

const voidMessage = (cents) => `La anulación devuelve ${formatMoney(cents)} en efectivo y pasa el efectivo`;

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
    if (!r.chance(0.25)) continue;
    const gross = round(BigInt(l.priceCents) * BigInt(l.quantityMilli), 1000);
    l.discount = r.chance(0.5)
      ? { kind: 'percent', value: r.chance(EDGE) ? 10_000 : r.int(1, 10_000) }
      : { kind: 'amount', value: r.chance(EDGE) && gross > 0 ? gross : r.int(1, 5000) };
  }
  let totalDiscount = null;
  if (r.chance(0.2)) {
    const { base } = expectedSale(lines, null);
    totalDiscount = r.chance(0.5)
      ? { kind: 'percent', value: r.chance(EDGE) ? 10_000 : r.int(1, 10_000) }
      : { kind: 'amount', value: r.chance(EDGE) && base > 0 ? base : r.int(1, 20_000) };
  }
  const expected = expectedSale(lines, totalDiscount);
  const total = expected.total ?? 1;
  const customer = r.chance(0.2) ? r.pick(s.customers) : null;
  let paid = customer ? r.int(0, total - 1) : total;
  if (customer && r.chance(0.3)) {
    // Lo fiado queda justo en el límite, o un centavo arriba.
    const edge = total - (customer.creditLimitCents - model.balance.get(customer.id)) - r.int(0, 1);
    if (edge >= 0 && edge < total) paid = edge;
  }
  const payments = paymentsFor(r, paid);
  const cash = cashOf(payments);
  const cashReceivedCents = receivedFor(r, cash);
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
  if (expected.problem) return rejected(s, response, { field: expected.problem }, 'venta que no cuadra');
  const creditCents = total - paid;
  if (customer && creditCents === 0) {
    return rejected(s, response, { field: 'payments', message: NOTHING_ON_CREDIT }, 'venta en L 0.00 a crédito');
  }
  if (customer && !accepted && model.balance.get(customer.id) + creditCents > customer.creditLimitCents) {
    return rejected(s, response, { field: 'customerId', code: CREDIT_OVER_LIMIT }, 'venta que pasa el límite');
  }
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  const saved = response.value.sale;

  // El detalle guardado es el del modelo, línea por línea, con el reparto exacto del descuento al total.
  assert.equal(saved.totalCents, expected.total);
  assert.equal(
    saved.subtotalCents,
    expected.lines.reduce((a, l) => a + l.gross, 0),
  );
  assert.equal(
    saved.linesDiscountCents,
    expected.lines.reduce((a, l) => a + l.discountCents, 0),
  );
  assert.equal(saved.totalDiscountCents, expected.totalDiscount);
  for (const [i, l] of saved.lines.entries()) {
    const e = expected.lines[i];
    assert.deepEqual(
      [l.grossCents, l.discountCents, l.baseQtyMilli, l.totalDiscountShareCents, l.netCents],
      [e.gross, e.discountCents, e.base, e.share, e.net],
      `línea ${i} (semilla ${s.seed})`,
    );
  }
  assert.equal(saved.payments.reduce((a, p) => a + p.amountCents, 0) + (saved.credit?.creditCents ?? 0), saved.totalCents);
  assert.equal(saved.changeCents, cashReceivedCents === null ? 0 : cashReceivedCents - cash);

  const shortfalls = expected.lines.map((e, i) => {
    if (lines[i].kind !== 'product') return 0;
    const id = lines[i].item.id;
    const stock = model.stock.get(id);
    const shortfall = Math.max(0, e.base - stock);
    model.stock.set(id, stock + shortfall - e.base);
    return shortfall;
  });
  if (customer) model.balance.set(customer.id, model.balance.get(customer.id) + creditCents);
  model.drawer += cash;
  model.soldCents += saved.totalCents;
  model.sales.push({
    id: saved.id,
    lines: lines.map((l, i) => ({ ...l, ...expected.lines[i], returnedQty: 0, refundedCents: 0 })),
    shortfalls,
    cash,
    customerId: customer?.id ?? null,
    creditCents,
    openCredit: creditCents,
    voided: false,
    returns: 0,
    total: saved.totalCents,
  });
}

// Lo devuelto de cada línea y lo que queda fiado de la venta, en la app igual que en el modelo.
function checkReturned(s, target, saved) {
  assert.deepEqual(
    saved.lines.map((l) => [l.returnedQtyMilli, l.returnableQtyMilli]),
    target.lines.map((l) => [l.returnedQty, l.kind === 'product' ? l.quantityMilli - l.returnedQty : 0]),
    `devuelto por línea (semilla ${s.seed})`,
  );
  const openCredit = saved.credit ? saved.credit.creditCents - saved.credit.returnedCreditCents : 0;
  assert.equal(openCredit, target.openCredit, `crédito abierto de la venta (semilla ${s.seed})`);
}

function saleReturn(s) {
  const { r, model } = s;
  const returnable = (l) => (l.kind === 'product' ? l.quantityMilli - l.returnedQty : 0);
  const candidates = model.sales.filter((x) => !x.voided && x.lines.some((l) => returnable(l) > 0));
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  const saved = s.ok('sales.get', { id: target.id });
  checkReturned(s, target, saved);
  const open = target.lines.map((line, i) => ({ line, saleLineId: saved.lines[i].id })).filter((x) => returnable(x.line) > 0);
  const chosen = open.filter(() => r.chance(0.6));
  if (chosen.length === 0) chosen.push(r.pick(open));
  const asked = chosen.map((x) => {
    const left = returnable(x.line);
    let qty = left;
    if (r.chance(0.6)) qty = x.line.item.allowsFraction ? r.int(1, left) : r.int(1, left / 1000) * 1000;
    return { ...x, qty };
  });
  const tooPrecise = asked.findIndex((a) => (BigInt(a.qty) * BigInt(a.line.factorMilli)) % 1000n !== 0n);
  const cumulative = (l, q) => round(BigInt(l.net) * BigInt(q), l.quantityMilli);
  const refunds = asked.map((a) => cumulative(a.line, a.line.returnedQty + a.qty) - cumulative(a.line, a.line.returnedQty));
  const refund = refunds.reduce((a, b) => a + b, 0);
  const creditPart = target.customerId ? Math.max(0, Math.min(refund, target.openCredit, model.balance.get(target.customerId))) : 0;
  const cashOut = refund - creditPart;
  if (tooPrecise < 0) emptyDrawerTo(s, cashOut);
  const response = s.call('sales.return', {
    id: crypto.randomUUID(),
    saleId: target.id,
    reason: 'Cliente devolvió',
    lines: asked.map((a) => ({ saleLineId: a.saleLineId, quantityMilli: a.qty })),
  });
  if (tooPrecise >= 0) {
    return rejected(s, response, { field: `lines.${tooPrecise}.quantityMilli` }, 'devolución con más de 3 decimales');
  }
  if (cashOut > model.drawer) {
    const message = `La devolución entrega ${formatMoney(cashOut)} en efectivo`;
    return rejected(s, response, { field: 'lines', message }, 'devolución sin efectivo en la caja');
  }
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  const after = response.value.sale;
  const last = after.returns.at(-1);
  assert.deepEqual(
    [last.refundCents, last.creditCents, last.lines.map((l) => l.refundCents)],
    [refund, creditPart, refunds],
    `devolución (semilla ${s.seed})`,
  );
  asked.forEach((a, i) => {
    a.line.returnedQty += a.qty;
    a.line.refundedCents += refunds[i];
    // Una línea devuelta completa devuelve exactamente lo que se cobró por ella.
    if (a.line.returnedQty === a.line.quantityMilli) assert.equal(a.line.refundedCents, a.line.net, `línea completa (semilla ${s.seed})`);
    const id = a.line.item.id;
    model.stock.set(id, model.stock.get(id) + (a.qty * a.line.factorMilli) / 1000);
  });
  target.openCredit -= creditPart;
  checkReturned(s, target, after);
  if (creditPart > 0) model.balance.set(target.customerId, model.balance.get(target.customerId) - creditPart);
  model.drawer -= cashOut;
  model.refundedCents += refund;
  target.returns += 1;
}

function saleVoid(s) {
  const { r, model } = s;
  const candidates = model.sales.filter((x) => !x.voided && x.returns === 0);
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  emptyDrawerTo(s, target.cash);
  const response = s.call('sales.void', { id: crypto.randomUUID(), saleId: target.id, reason: 'Cobro repetido' });
  if (target.cash > model.drawer) return rejected(s, response, { message: voidMessage(target.cash) }, 'anulación sin efectivo en la caja');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  target.lines.forEach((l, i) => {
    if (l.kind === 'product') model.stock.set(l.item.id, model.stock.get(l.item.id) + l.base - target.shortfalls[i]);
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
  let amount = r.int(1, balance);
  if (r.chance(0.1)) amount = balance + r.int(1, 500);
  else if (r.chance(EDGE)) amount = balance;
  const payments = paymentsFor(r, amount);
  const cash = cashOf(payments);
  const cashReceivedCents = receivedFor(r, cash);
  const response = s.call('credit.pay', { id: crypto.randomUUID(), customerId: customer.id, payments, cashReceivedCents });
  if (amount > balance) return rejected(s, response, { field: 'payments', message: 'El abono pasa el saldo' }, 'abono que pasa el saldo');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  const { payment } = response.value;
  assert.deepEqual(
    [payment.amountCents, payment.cashReceivedCents, payment.changeCents],
    [amount, cashReceivedCents, cashReceivedCents === null ? 0 : cashReceivedCents - cash],
    `abono (semilla ${s.seed})`,
  );
  model.balance.set(customer.id, balance - amount);
  model.drawer += cash;
  model.payments.push({ id: payment.id, customerId: customer.id, amount, cash, voided: false });
}

function creditPaymentVoid(s) {
  const { r, model } = s;
  const candidates = model.payments.filter((p) => !p.voided);
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  emptyDrawerTo(s, target.cash);
  const response = s.call('credit.voidPayment', { id: crypto.randomUUID(), paymentId: target.id, reason: 'Abono repetido' });
  if (target.cash > model.drawer) return rejected(s, response, { message: voidMessage(target.cash) }, 'anulación de abono sin efectivo');
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  model.balance.set(target.customerId, model.balance.get(target.customerId) + target.amount);
  model.drawer -= target.cash;
  target.voided = true;
}

function withdrawal(s) {
  const { r, model } = s;
  let amount = r.int(1, Math.max(1, Math.floor(model.drawer / 4)));
  if (r.chance(0.15)) amount = model.drawer + r.int(1, 1000);
  else if (model.drawer > 0 && r.chance(EDGE)) amount = model.drawer;
  if (amount <= model.drawer) return withdraw(s, amount);
  const response = s.call('cash.withdraw', { id: crypto.randomUUID(), amountCents: amount, reason: 'Compra de bolsas' });
  rejected(s, response, { field: 'amountCents', message: 'La salida pasa el efectivo' }, 'salida que pasa el efectivo');
}

// Una salida se anula solo con su caja abierta: las de días anteriores se rechazan.
function withdrawalVoid(s) {
  const { r, model } = s;
  const candidates = model.withdrawals.filter((w) => !w.voided);
  if (candidates.length === 0) return;
  const target = r.pick(candidates);
  const response = s.call('cash.voidWithdrawal', { id: crypto.randomUUID(), withdrawalId: target.id, reason: 'Salida repetida' });
  if (target.day !== model.day) {
    return rejected(s, response, { message: 'La caja de esta salida ya se cerró' }, 'anulación de salida de otro día');
  }
  assert.equal(response.ok, true, `${response.message} (semilla ${s.seed})`);
  model.drawer += target.amount;
  target.voided = true;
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

// Cierra con lo contado, a veces con una diferencia, y devuelve lo contado y la caja.
function closeCash(s) {
  const { r, model } = s;
  const counted = Math.max(0, model.drawer + (r.chance(0.3) ? r.int(-500, 500) : 0));
  const { session } = s.ok('cash.close', { id: crypto.randomUUID(), countedCashCents: counted });
  assert.equal(session.closing.differenceCents, counted - model.drawer, `diferencia del cierre (semilla ${s.seed})`);
  return { counted, sessionId: session.id };
}

async function nextDay(s) {
  const { r, model } = s;
  check(s, 'al cerrar el día');
  let closed = closeCash(s);
  if (r.chance(0.3)) {
    s.ok('cash.reopen', { id: crypto.randomUUID(), sessionId: closed.sessionId, reason: 'Conteo equivocado' });
    check(s, 'al reabrir');
    closed = closeCash(s);
  }
  const now = s.clock.now();
  s.clock.advance(24 * 60 + DAY_START_MINUTES - (now.getUTCHours() * 60 + now.getUTCMinutes()));
  await s.relogin();
  // La caja de mañana abre con lo contado: la diferencia queda en el cierre.
  openCashToday(s.api, closed.counted);
  model.drawer = closed.counted;
  model.day += 1;
}

const OPERATION_WEIGHTS = [
  [sale, 60],
  [saleReturn, 12],
  [saleVoid, 8],
  [creditPayment, 10],
  [creditPaymentVoid, 4],
  [withdrawal, 6],
  [withdrawalVoid, 3],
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
    if (OPERATIONS >= OPS_PER_DAY) assert.ok(s.model.rejected > 0, 'la corrida tiene que probar también datos que la app rechaza');

    // Los reportes del periodo completo dan lo mismo que el modelo.
    const from = todayLocal(DEFAULT_TIME_ZONE, firstDay);
    const to = todayLocal(DEFAULT_TIME_ZONE, s.clock.now());
    const report = s.ok('reports.get', { key: 'ventas', period: { mode: 'range', from, to } });
    const value = (label) => report.summary.find((x) => x.label === label).value;
    const net = s.model.soldCents - s.model.refundedCents;
    assert.equal(value('Total vendido'), s.model.soldCents);
    assert.equal(value('Devoluciones'), s.model.refundedCents);
    assert.equal(value('Vendido menos devoluciones'), net);
    const totals = (key) => report.sections.find((x) => x.key === key).totals.values;
    assert.equal(totals('products').netCents + totals('services').soldCents, net);
    const owed = s.ok('reports.get', { key: 'cuentas-por-cobrar', period: { mode: 'range', from, to } });
    assert.equal(
      owed.sections[0].totals.values.closingCents,
      [...s.model.balance.values()].reduce((a, b) => a + b, 0),
    );
  });
}
