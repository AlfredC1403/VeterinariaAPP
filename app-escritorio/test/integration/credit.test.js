import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loginReady, openCashToday, PASSWORDS, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';
import {
  CREDIT_OVER_LIMIT,
  CUSTOMER_NOT_FOUND,
  DUPLICATE_IDENTITY,
  NOTHING_OWED,
  PAYMENT_ALREADY_VOIDED,
  PAYMENT_REPEATED,
  ZERO_LIMIT,
} from '../../src/renderer/js/shared/credit.js';
import { SALE_REPEATED } from '../../src/renderer/js/shared/sales.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const fails = (response, field, message) => {
  assert.equal(response.ok, false);
  assert.deepEqual([response.field, response.message], [field, message]);
};
const uuid = () => crypto.randomUUID();

async function shop(t, { username = 'cajero' } = {}) {
  const ctx = await preparedDb(t);
  await loginReady(ctx.sessions, username);
  openCashToday(ctx.api);
  // Cada llamada pasa un minuto después de la anterior, como en la sucursal: el historial queda en orden.
  const call = (name, args) => {
    ctx.clock.advance(1);
    return ctx.api.call(name, args);
  };
  const category = ok(call('categories.create', { name: 'Medicinas' }));
  const unit = ok(call('units.create', { name: 'pastilla' }));
  const product = ok(
    call('products.create', {
      code: 'MED-001',
      name: 'Meloxicam 15 mg',
      categoryId: category.id,
      unitId: unit.id,
      allowsFraction: false,
      tracksExpiry: false,
      costCents: 100,
      priceCents: 10000,
    }),
  );
  ok(call('inventory.entry', { id: uuid(), itemId: product.id, quantityMilli: 100000, unitCostCents: 100 }));
  const consulta = ok(call('services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 }));
  const customer = (args = {}) => ok(call('customers.create', { name: 'Juan Pérez', creditLimitCents: 100000, ...args }));
  // Venta de qty pastillas a L 100.00 cada una, con lo pagado en efectivo y el resto a crédito.
  const sell = (customerId, qty, paidCents, extra = {}) =>
    call('sales.create', {
      id: uuid(),
      lines: [{ itemId: product.id, saleUnitId: null, quantityMilli: qty * 1000, priceCents: 10000, discount: null }],
      totalDiscount: null,
      payments: paidCents ? [{ method: 'cash', amountCents: paidCents }] : [],
      cashReceivedCents: null,
      credit: customerId === null ? null : { customerId, overLimitAccepted: false },
      ...extra,
    });
  const pay = (customerId, payments, extra = {}) =>
    call('credit.pay', { id: uuid(), customerId, payments, cashReceivedCents: null, ...extra });
  return { ...ctx, call, product, consulta, customer, sell, pay };
}

const balance = (c, id) => ok(c.call('customers.get', { id })).balanceCents;

// El saldo contado directo de las tablas: compras a crédito menos abonos, devoluciones y anulaciones (plan, Fase 6).
function balanceFromTables(db, customerId) {
  const one = (sql) => db.prepare(sql).pluck().get(customerId);
  return (
    one('SELECT coalesce(sum(credit_cents), 0) FROM sale_credits WHERE customer_id = ?') -
    one(
      'SELECT coalesce(sum(sc.credit_cents), 0) FROM sale_credits sc JOIN sale_voids v ON v.sale_id = sc.sale_id WHERE sc.customer_id = ?',
    ) -
    one('SELECT coalesce(sum(credit_cents), 0) FROM sale_return_credits WHERE customer_id = ?') -
    one('SELECT coalesce(sum(amount_cents), 0) FROM credit_payments WHERE customer_id = ?') +
    one(
      'SELECT coalesce(sum(p.amount_cents), 0) FROM credit_payments p JOIN credit_payment_voids v ON v.payment_id = p.id WHERE p.customer_id = ?',
    )
  );
}

test('clientes: crear, cambiar, desactivar y avisos de cada campo', async (t) => {
  const c = await shop(t);
  const juan = c.customer({ identity: ' 0801-1990-12345 ', phone: '9876-5432' });
  assert.deepEqual(
    { ...juan },
    {
      id: juan.id,
      name: 'Juan Pérez',
      identity: '0801-1990-12345',
      phone: '9876-5432',
      creditLimitCents: 100000,
      balanceCents: 0,
      active: true,
    },
  );
  fails(c.call('customers.create', { name: '  ', creditLimitCents: 100 }), 'name', 'Ingresar el nombre del cliente.');
  fails(c.call('customers.create', { name: 'x'.repeat(81), creditLimitCents: 100 }), 'name', 'El nombre admite hasta 80 caracteres.');
  // La misma identidad escrita sin guiones se repite.
  fails(c.call('customers.create', { name: 'Otro', identity: '0801199012345', creditLimitCents: 100 }), 'identity', DUPLICATE_IDENTITY);
  fails(
    c.call('customers.create', { name: 'Otro', identity: '0801/1990', creditLimitCents: 100 }),
    'identity',
    'La identidad lleva solo números, letras y guiones, por ejemplo 0801-1990-12345.',
  );
  fails(
    c.call('customers.create', { name: 'Otro', phone: 'llamar', creditLimitCents: 100 }),
    'phone',
    'El teléfono lleva solo números, espacios y guiones, por ejemplo 9876-5432.',
  );
  fails(c.call('customers.create', { name: 'Otro', creditLimitCents: 0 }), 'creditLimitCents', ZERO_LIMIT);
  fails(c.call('customers.create', { name: 'Otro', creditLimitCents: -1 }), 'creditLimitCents', 'El monto no puede ser negativo.');
  fails(c.call('customers.create', { name: 'Otro', creditLimitCents: null }), 'creditLimitCents', 'Ingresar el límite de crédito.');
  // Sin identidad ni teléfono, y dos clientes sin identidad no chocan.
  const ana = c.customer({ name: 'Ana López' });
  c.customer({ name: 'Ana López', identity: '' });
  assert.equal(ana.identity, null);

  // Cambiar solo el límite audita solo el límite; cambiar sin diferencias no audita.
  const changed = ok(
    c.call('customers.update', {
      id: juan.id,
      name: 'Juan Pérez',
      identity: '0801-1990-12345',
      phone: '9876-5432',
      creditLimitCents: 150050,
    }),
  );
  assert.equal(changed.creditLimitCents, 150050);
  ok(
    c.call('customers.update', {
      id: juan.id,
      name: 'Juan Pérez',
      identity: '0801-1990-12345',
      phone: '9876-5432',
      creditLimitCents: 150050,
    }),
  );
  // Su propia identidad no cuenta como repetida.
  ok(c.call('customers.update', { id: juan.id, name: 'Juan Pérez', identity: '0801199012345', phone: null, creditLimitCents: 150050 }));
  const updates = c.db.prepare("SELECT before_value, after_value FROM audit_log WHERE action = 'customer_updated' ORDER BY id").all();
  assert.equal(updates.length, 2);
  assert.equal(
    auditDetail({
      action: 'customer_updated',
      entity: 'customer',
      before: JSON.parse(updates[0].before_value),
      after: JSON.parse(updates[0].after_value),
    }),
    'Límite de crédito: de L 1,000.00 a L 1,500.50',
  );
  assert.equal(
    auditDetail({
      action: 'customer_created',
      entity: 'customer',
      after: JSON.parse(c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'customer_created'").pluck().get()),
    }),
    'Nombre: Juan Pérez. Identidad: 0801-1990-12345. Teléfono: 9876-5432. Límite de crédito: L 1,000.00',
  );

  ok(c.call('customers.setActive', { id: juan.id, active: false }));
  ok(c.call('customers.setActive', { id: juan.id, active: false }));
  assert.equal(c.db.prepare("SELECT count(*) FROM audit_log WHERE action = 'customer_deactivated'").pluck().get(), 1);
  assert.equal(ok(c.call('customers.setActive', { id: juan.id, active: true })).active, true);
  const missing = c.call('customers.get', { id: 9999 });
  assert.deepEqual([missing.ok, missing.code], [false, CUSTOMER_NOT_FOUND]);
  // Un cliente no se borra.
  assert.throws(() => c.db.prepare('DELETE FROM customers WHERE id = ?').run(ana.id), /no se pueden borrar/);
});

test('lista de clientes: búsqueda sin tildes o por identidad sin guiones, con saldo y paginación', async (t) => {
  const c = await shop(t);
  const juan = c.customer({ identity: '0801-1990-12345' });
  const maria = c.customer({ name: 'María Núñez' });
  const pedro = c.customer({ name: 'Pedro Castro' });
  ok(c.call('customers.setActive', { id: pedro.id, active: false }));
  ok(c.sell(juan.id, 3, 10000));
  const names = (args) => ok(c.call('customers.list', args)).rows.map((r) => r.name);
  assert.deepEqual(names({}), ['Juan Pérez', 'María Núñez']);
  assert.deepEqual(names({ status: 'all' }), ['Juan Pérez', 'María Núñez', 'Pedro Castro']);
  assert.deepEqual(names({ search: 'nunez' }), ['María Núñez']);
  assert.deepEqual(names({ search: '0801199' }), ['Juan Pérez']);
  assert.deepEqual(names({ search: '100%' }), []);
  assert.deepEqual(names({ owing: 'owing' }), ['Juan Pérez']);
  const list = ok(c.call('customers.list', { pageSize: 10 }));
  assert.equal(list.owedCents, 20000);
  assert.equal(list.rows[0].balanceCents, 20000);
  assert.equal(list.anyCustomer, true);
  for (let i = 0; i < 12; i += 1) c.customer({ name: `Cliente ${String(i).padStart(2, '0')}` });
  const shown = ok(c.call('customers.list', { pageSize: 10, showId: maria.id }));
  assert.equal(shown.page, 2);
  assert.ok(shown.rows.some((r) => r.id === maria.id));
  // Para vender a crédito solo salen los activos, con la identidad exacta primero.
  const found = ok(c.call('customers.search', { search: 'pedro' })).rows;
  assert.deepEqual(found, []);
  assert.deepEqual(ok(c.call('customers.search', { search: '' })).rows, []);
  assert.equal(ok(c.call('customers.search', { search: '0801-1990-12345' })).rows[0].id, juan.id);
});

test('el aviso del límite sale cuando el saldo más lo fiado pasa el límite, y quien vende decide', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  // Ejemplo del plan: límite L 1,000 y venta de L 1,200 con L 500 pagados. Debe L 700, que no pasa el límite.
  const first = ok(c.sell(juan.id, 12, 50000)).sale;
  assert.deepEqual(first.credit, {
    customerId: juan.id,
    customerName: 'Juan Pérez',
    creditCents: 70000,
    returnedCreditCents: 0,
    balanceCents: 70000,
    overLimit: false,
  });
  assert.equal(balance(c, juan.id), 70000);
  // Otras 4 pastillas sin pagar nada: 700 + 400 = 1,100 pasa el límite de 1,000.
  const warned = c.sell(juan.id, 4, 0);
  assert.deepEqual(
    [warned.ok, warned.code, warned.message],
    [false, CREDIT_OVER_LIMIT, 'Con esta venta, Juan Pérez quedaría debiendo L 1,100.00 y su límite es L 1,000.00.'],
  );
  const second = ok(c.sell(juan.id, 4, 0, { credit: { customerId: juan.id, overLimitAccepted: true } })).sale;
  assert.equal(second.credit.overLimit, true);
  assert.deepEqual(second.payments, []);
  assert.equal(balance(c, juan.id), 110000);
  assert.equal(balanceFromTables(c.db, juan.id), 110000);
  const audit = c.db.prepare("SELECT before_value, after_value FROM audit_log WHERE action = 'credit_sale' ORDER BY id").all();
  assert.equal(audit.length, 2);
  assert.equal(
    auditDetail({
      action: 'credit_sale',
      userId: 2,
      entity: 'customer',
      targetName: 'Juan Pérez',
      before: JSON.parse(audit[1].before_value),
      after: JSON.parse(audit[1].after_value),
    }),
    'Cliente: Juan Pérez. Venta: P-000002. Total de la venta: L 400.00. Límite de crédito: L 1,000.00. Pagado al vender: L 0.00. A crédito: L 400.00. Pasó el límite: sí. Saldo: de L 700.00 a L 1,100.00',
  );
  // Ventas registradas muestra a quién se fió.
  const rows = ok(c.call('sales.list', {})).rows;
  assert.deepEqual(
    rows.map((r) => [r.code, r.creditCents, r.customerName]),
    [
      ['P-000002', 40000, 'Juan Pérez'],
      ['P-000001', 70000, 'Juan Pérez'],
    ],
  );
});

test('la venta a crédito revisa el cliente y lo pagado', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  fails(
    c.sell(juan.id, 2, 20000),
    'payments',
    'Lo pagado cubre todo el total y no queda nada a crédito. Quitar Vender a crédito o bajar lo pagado.',
  );
  fails(c.sell(juan.id, 2, 30000), 'payments', 'Los pagos pasan el total por L 100.00. Revisar los montos.');
  // Sin crédito, faltar dinero sigue avisando como en la Fase 5.
  fails(c.sell(null, 2, 10000), 'payments', 'Faltan L 100.00 para completar el total.');
  // Con centavos: L 200.00 con L 0.01 pagado deja L 199.99 a crédito.
  const sale = ok(c.sell(juan.id, 2, 1)).sale;
  assert.equal(sale.credit.creditCents, 19999);
  assert.equal(c.db.prepare('SELECT count(*) FROM sales').pluck().get(), 1);
});

test('abonos con pago mixto: bajan el saldo, calculan el cambio, no pasan el saldo y no se repiten', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  fails(c.pay(juan.id, [{ method: 'cash', amountCents: 100 }]), null, NOTHING_OWED);
  ok(c.sell(juan.id, 7, 0));
  fails(c.pay(juan.id, []), 'payments', 'Ingresar el monto del abono.');
  fails(
    c.pay(juan.id, [{ method: 'transfer', amountCents: 100 }], { cashReceivedCents: 500 }),
    'cashReceivedCents',
    'El efectivo recibido solo va con un pago en efectivo.',
  );
  const id = uuid();
  const args = {
    id,
    customerId: juan.id,
    payments: [
      { method: 'transfer', amountCents: 10000 },
      { method: 'cash', amountCents: 20050 },
    ],
    cashReceivedCents: 50000,
  };
  const first = ok(c.call('credit.pay', args));
  assert.equal(first.duplicate, false);
  assert.deepEqual(
    {
      code: first.payment.code,
      amount: first.payment.amountCents,
      change: first.payment.changeCents,
      before: first.payment.balanceBeforeCents,
    },
    { code: 'P-A-000001', amount: 30050, change: 29950, before: 70000 },
  );
  assert.deepEqual(
    first.payment.payments.map((p) => p.method),
    ['cash', 'transfer'],
  );
  assert.equal(balance(c, juan.id), 39950);
  // El mismo id con los mismos datos no abona dos veces (RD-30); con otros datos se rechaza.
  assert.equal(ok(c.call('credit.pay', args)).duplicate, true);
  fails(c.call('credit.pay', { ...args, payments: [{ method: 'cash', amountCents: 100 }] }), null, PAYMENT_REPEATED);
  assert.equal(balance(c, juan.id), 39950);
  // Un cliente desactivado puede seguir abonando lo que debe.
  ok(c.call('customers.setActive', { id: juan.id, active: false }));
  ok(c.pay(juan.id, [{ method: 'card', amountCents: 39950 }]));
  assert.equal(balance(c, juan.id), 0);
  const audit = c.db.prepare("SELECT before_value, after_value FROM audit_log WHERE action = 'credit_payment' ORDER BY id").all();
  assert.equal(
    auditDetail({
      action: 'credit_payment',
      entity: 'customer',
      before: JSON.parse(audit[0].before_value),
      after: JSON.parse(audit[0].after_value),
    }),
    'Abono: P-A-000001. Monto del abono: L 300.50. Saldo: de L 700.00 a L 399.50',
  );
  assert.throws(() => c.db.prepare('UPDATE credit_payments SET amount_cents = 1').run(), /no se pueden cambiar/);
  assert.throws(() => c.db.prepare('DELETE FROM credit_payment_methods').run(), /no se pueden borrar/);
});

test('anular un abono sube el saldo; anular una venta a crédito lo baja, aunque quede a favor', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  const sale = ok(c.sell(juan.id, 5, 10000)).sale;
  const payment = ok(c.pay(juan.id, [{ method: 'cash', amountCents: 40000 }])).payment;
  assert.equal(balance(c, juan.id), 0);
  const voidArgs = { id: uuid(), paymentId: payment.id, reason: '  ' };
  fails(c.call('credit.voidPayment', voidArgs), 'reason', 'Escribir el motivo de la anulación.');
  voidArgs.reason = 'Se registró en el cliente equivocado';
  const voided = ok(c.call('credit.voidPayment', voidArgs));
  assert.equal(voided.payment.void.reason, 'Se registró en el cliente equivocado');
  assert.equal(ok(c.call('credit.voidPayment', voidArgs)).duplicate, true);
  fails(c.call('credit.voidPayment', { ...voidArgs, id: uuid() }), null, PAYMENT_ALREADY_VOIDED);
  fails(
    c.call('credit.voidPayment', { id: uuid(), paymentId: 'x', reason: 'a' }),
    null,
    'No se encontró el abono. Volver a abrir el cliente.',
  );
  assert.equal(balance(c, juan.id), 40000);
  // Se abona de nuevo y después se anula la venta: queda L 400.00 a favor del cliente.
  ok(c.pay(juan.id, [{ method: 'cash', amountCents: 40000 }]));
  ok(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'El cliente no se llevó nada' }));
  assert.equal(balance(c, juan.id), -40000);
  assert.equal(balanceFromTables(c.db, juan.id), -40000);
  const audit = c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'sale_voided'").pluck().get();
  assert.equal(
    auditDetail({ action: 'sale_voided', entity: 'sale', after: JSON.parse(audit) }),
    'Venta: P-000001. Cliente: Juan Pérez. Motivo de la anulación: El cliente no se llevó nada. Total de la venta: L 500.00. A crédito: L 400.00',
  );
  // Sin saldo pendiente no se abona.
  fails(c.pay(juan.id, [{ method: 'cash', amountCents: 100 }]), null, NOTHING_OWED);

  const history = ok(c.call('customers.history', { customerId: juan.id }));
  assert.deepEqual(
    history.rows.map((r) => [r.kind, r.code, r.amountCents, r.balanceAfterCents, r.voided]),
    [
      ['sale_void', 'P-000001', -40000, -40000, false],
      ['payment', 'P-A-000002', -40000, 0, false],
      ['payment_void', 'P-A-000001', 40000, 40000, false],
      ['payment', 'P-A-000001', -40000, 0, true],
      ['credit_sale', 'P-000001', 40000, 40000, false],
    ],
  );
  assert.equal(history.rows[0].note, 'El cliente no se llevó nada');
  assert.deepEqual(history.rows[1].payments, [{ method: 'cash', amountCents: 40000 }]);
  assert.equal(history.total, 5);
});

test('devolver de una venta a crédito baja primero lo que quedó debiendo de ella', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  // 5 pastillas, L 500.00: L 200.00 pagados y L 300.00 a crédito.
  const sale = ok(c.sell(juan.id, 5, 20000)).sale;
  const lineId = sale.lines[0].id;
  const giveBack = (qty) =>
    ok(
      c.call('sales.return', {
        id: uuid(),
        saleId: sale.id,
        reason: 'No las usó',
        lines: [{ saleLineId: lineId, quantityMilli: qty * 1000 }],
      }),
    ).sale;
  // 2 pastillas: L 200.00 que bajan el saldo.
  let after = giveBack(2);
  assert.equal(balance(c, juan.id), 10000);
  assert.deepEqual(
    after.returns.map((r) => [r.refundCents, r.creditCents]),
    [[20000, 20000]],
  );
  // 2 más: L 100.00 bajan lo que queda a crédito y L 100.00 salen de la caja.
  after = giveBack(2);
  assert.equal(balance(c, juan.id), 0);
  assert.deepEqual(after.returns.at(-1).creditCents, 10000);
  assert.equal(after.credit.returnedCreditCents, 30000);
  // La última va toda en efectivo.
  after = giveBack(1);
  assert.equal(after.returns.at(-1).creditCents, 0);
  assert.equal(balance(c, juan.id), 0);
  assert.equal(balanceFromTables(c.db, juan.id), 0);
  const audit = c.db.prepare("SELECT after_value FROM audit_log WHERE action = 'sale_returned' ORDER BY id").pluck().all();
  assert.match(
    auditDetail({ action: 'sale_returned', entity: 'sale', after: JSON.parse(audit[1]) }),
    /Cliente: Juan Pérez\..*A crédito: L 100\.00/,
  );
  assert.doesNotMatch(auditDetail({ action: 'sale_returned', entity: 'sale', after: JSON.parse(audit[2]) }), /A crédito/);
});

test('el saldo coincide con compras menos abonos, devoluciones y anulaciones en cada paso', async (t) => {
  const c = await shop(t);
  const juan = c.customer({ creditLimitCents: 99999999 });
  const ana = c.customer({ name: 'Ana', creditLimitCents: 99999999 });
  const check = () => {
    for (const who of [juan, ana]) {
      const listed = ok(c.call('customers.list', { status: 'all' })).rows.find((r) => r.id === who.id).balanceCents;
      const history = ok(c.call('customers.history', { customerId: who.id, pageSize: 50 })).rows;
      assert.equal(balance(c, who.id), balanceFromTables(c.db, who.id));
      assert.equal(listed, balanceFromTables(c.db, who.id));
      assert.equal(history[0]?.balanceAfterCents ?? 0, balanceFromTables(c.db, who.id));
    }
  };
  const sales = [];
  const payments = [];
  for (let step = 0; step < 20; step += 1) {
    const who = step % 3 === 0 ? ana : juan;
    if (step % 4 === 3 && payments.length) {
      const p = payments.shift();
      ok(c.call('credit.voidPayment', { id: uuid(), paymentId: p.id, reason: 'Revisión' }));
    } else if (step % 5 === 4 && sales.length) {
      const s = sales.shift();
      ok(c.call('sales.void', { id: uuid(), saleId: s.id, reason: 'Revisión' }));
    } else {
      const sale = ok(c.sell(who.id, 3, 1234)).sale;
      sales.push(sale);
      const owed = balance(c, who.id);
      if (owed > 0) payments.push(ok(c.pay(who.id, [{ method: 'cash', amountCents: Math.min(owed, 777) }])).payment);
    }
    check();
  }
});

test('el superadmin consulta clientes pero no los cambia ni recibe abonos; el administrador sí', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  ok(c.sell(juan.id, 2, 0));
  await loginReady(c.sessions, 'moises', PASSWORDS.superadmin);
  assert.equal(ok(c.call('customers.list', {})).total, 1);
  fails(c.call('customers.create', { name: 'X', creditLimitCents: 100 }), null, FORBIDDEN);
  fails(c.call('customers.update', { id: juan.id, name: 'X', creditLimitCents: 100 }), null, FORBIDDEN);
  fails(c.call('customers.setActive', { id: juan.id, active: false }), null, FORBIDDEN);
  fails(c.pay(juan.id, [{ method: 'cash', amountCents: 100 }]), null, FORBIDDEN);
  fails(c.call('credit.voidPayment', { id: uuid(), paymentId: uuid(), reason: 'x' }), null, FORBIDDEN);
  await loginReady(c.sessions, 'administrador');
  ok(c.pay(juan.id, [{ method: 'cash', amountCents: 100 }]));
  const payment = ok(c.call('customers.history', { customerId: juan.id })).rows[0];
  assert.equal(ok(c.call('credit.payment', { id: payment.refId })).customerName, 'Juan Pérez');
});

test('devolver después de un abono no deja saldo a favor: lo que ya se pagó vuelve en efectivo', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  // 5 pastillas, L 500.00: L 200.00 pagados y L 300.00 a crédito; después abona L 100.00 y debe L 200.00.
  const sale = ok(c.sell(juan.id, 5, 20000)).sale;
  ok(c.pay(juan.id, [{ method: 'cash', amountCents: 10000 }]));
  assert.equal(ok(c.call('sales.get', { id: sale.id })).credit.balanceCents, 20000);
  const giveBack = (qty) =>
    ok(
      c.call('sales.return', {
        id: uuid(),
        saleId: sale.id,
        reason: 'No las usó',
        lines: [{ saleLineId: sale.lines[0].id, quantityMilli: qty * 1000 }],
      }),
    ).sale;
  // 3 pastillas, L 300.00: baja los L 200.00 que debe y L 100.00 salen de la caja.
  let after = giveBack(3);
  assert.equal(after.returns.at(-1).creditCents, 20000);
  assert.equal(after.credit.balanceCents, 0);
  // Ya no debe nada: la siguiente va toda en efectivo y el saldo no queda a favor.
  after = giveBack(1);
  assert.equal(after.returns.at(-1).creditCents, 0);
  assert.equal(balance(c, juan.id), 0);
  assert.equal(balanceFromTables(c.db, juan.id), 0);
  // La auditoría guarda el saldo antes y después (RD-33).
  const audit = c.db.prepare("SELECT before_value, after_value FROM audit_log WHERE action = 'sale_returned' ORDER BY id").all();
  assert.deepEqual(
    audit.map((a) => [JSON.parse(a.before_value)?.balanceCents, JSON.parse(a.after_value).balanceCents]),
    [
      [20000, 0],
      [undefined, undefined],
    ],
  );
  // La parte a crédito de una devolución solo puede ir al cliente de la venta.
  const other = c.customer({ name: 'Ana López' });
  const returnId = c.db.prepare('SELECT id FROM sale_returns ORDER BY created_at DESC').pluck().get();
  assert.throws(
    () => c.db.prepare('INSERT INTO sale_return_credits (return_id, customer_id, credit_cents) VALUES (?, ?, 1)').run(returnId, other.id),
    /al cliente de la venta/,
  );
});

test('anular una venta a crédito guarda el saldo del cliente antes y después', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  ok(c.sell(juan.id, 2, 0));
  const sale = ok(c.sell(juan.id, 3, 10000)).sale;
  ok(c.call('sales.void', { id: uuid(), saleId: sale.id, reason: 'Se cobró dos veces' }));
  const audit = c.db.prepare("SELECT before_value, after_value FROM audit_log WHERE action = 'sale_voided'").get();
  assert.equal(
    auditDetail({ action: 'sale_voided', entity: 'sale', before: JSON.parse(audit.before_value), after: JSON.parse(audit.after_value) }),
    'Venta: P-000002. Cliente: Juan Pérez. Motivo de la anulación: Se cobró dos veces. Total de la venta: L 300.00. A crédito: L 200.00. Saldo: de L 400.00 a L 200.00',
  );
});

test('el aviso no sale cuando el saldo más lo fiado llega justo al límite', async (t) => {
  const c = await shop(t);
  const juan = c.customer({ creditLimitCents: 50000 });
  ok(c.sell(juan.id, 2, 0));
  // 200 + 300 = 500, igual al límite: no avisa.
  const sale = ok(c.sell(juan.id, 3, 0)).sale;
  assert.equal(sale.credit.overLimit, false);
  // Aceptar el aviso cuando ya no hace falta no marca la venta como pasada del límite.
  ok(c.pay(juan.id, [{ method: 'cash', amountCents: 50000 }]));
  const accepted = ok(c.sell(juan.id, 1, 0, { credit: { customerId: juan.id, overLimitAccepted: true } })).sale;
  assert.equal(accepted.credit.overLimit, false);
  // Llega otra vez justo al límite y un centavo más ya avisa.
  assert.equal(ok(c.sell(juan.id, 4, 0)).sale.credit.overLimit, false);
  assert.equal(c.sell(juan.id, 1, 9999).code, CREDIT_OVER_LIMIT);
});

test('un reintento de venta o de abono con otro cliente u otros pagos se rechaza', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  const ana = c.customer({ name: 'Ana López' });
  const args = {
    id: uuid(),
    lines: [{ itemId: c.product.id, saleUnitId: null, quantityMilli: 2000, priceCents: 10000, discount: null }],
    totalDiscount: null,
    payments: [],
    cashReceivedCents: null,
    credit: { customerId: juan.id, overLimitAccepted: false },
  };
  ok(c.call('sales.create', args));
  assert.equal(ok(c.call('sales.create', args)).duplicate, true);
  const repeated = SALE_REPEATED;
  const sameSale = (extra) => c.call('sales.create', { ...args, ...extra }).message;
  assert.equal(sameSale({ credit: { customerId: ana.id, overLimitAccepted: false } }), repeated);
  assert.equal(sameSale({ credit: null, payments: [{ method: 'cash', amountCents: 20000 }] }), repeated);
  const cashSale = { ...args, id: uuid(), credit: null, payments: [{ method: 'cash', amountCents: 20000 }] };
  ok(c.call('sales.create', cashSale));
  assert.equal(c.call('sales.create', { ...cashSale, credit: { customerId: juan.id, overLimitAccepted: false } }).message, repeated);
  assert.equal(balance(c, ana.id), 0);
  const pay = { id: uuid(), customerId: juan.id, payments: [{ method: 'cash', amountCents: 5000 }], cashReceivedCents: null };
  ok(c.call('credit.pay', pay));
  fails(c.call('credit.pay', { ...pay, payments: [{ method: 'card', amountCents: 5000 }] }), null, PAYMENT_REPEATED);
  assert.equal(ok(c.call('credit.pay', pay)).duplicate, true);
});

test('credit en false es una venta al contado, y la identidad o el teléfono como número se rechaza', async (t) => {
  const c = await shop(t);
  const sale = ok(c.sell(null, 2, 20000, { credit: false })).sale;
  assert.equal(sale.credit, null);
  for (const field of ['identity', 'phone']) {
    const response = c.call('customers.create', { name: 'Ana', creditLimitCents: 100, [field]: 80119901 });
    assert.equal(response.ok, false);
  }
  assert.equal(c.db.prepare('SELECT count(*) FROM customers').pluck().get(), 0);
});

test('mensajes de la venta a crédito y del abono dicen qué hacer', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  fails(c.sell(9999, 2, 0), 'customerId', 'No se encontró el cliente. Volver a la lista de clientes.');
  ok(c.sell(juan.id, 7, 0));
  fails(
    c.pay(juan.id, [{ method: 'cash', amountCents: 70001 }]),
    'payments',
    'El abono pasa el saldo por L 0.01. Bajar el abono a L 700.00 o menos.',
  );
  ok(c.call('customers.setActive', { id: juan.id, active: false }));
  fails(
    c.sell(juan.id, 2, 0),
    'customerId',
    'El cliente Juan Pérez está desactivado y ya no compra a crédito. Activarlo en Clientes con crédito o elegir otro cliente.',
  );
});

test('buscar un texto sin letras ni números ordena por nombre', async (t) => {
  const c = await shop(t);
  c.customer({ name: 'Luis-Mejía' });
  c.customer({ name: 'Ana-María', identity: '0801-1990-12345' });
  assert.deepEqual(
    ok(c.call('customers.search', { search: '-' })).rows.map((r) => r.name),
    ['Ana-María', 'Luis-Mejía'],
  );
});

test('dos movimientos en el mismo instante quedan en el mismo orden en el saldo y en la página', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  const sale = ok(c.sell(juan.id, 6, 0)).sale;
  // Sin avanzar el reloj: dos devoluciones de la misma venta con la misma hora.
  for (let i = 0; i < 2; i += 1) {
    ok(
      c.api.call('sales.return', {
        id: uuid(),
        saleId: sale.id,
        reason: 'No las usó',
        lines: [{ saleLineId: sale.lines[0].id, quantityMilli: (i + 1) * 1000 }],
      }),
    );
  }
  const rows = ok(c.call('customers.history', { customerId: juan.id })).rows;
  assert.equal(rows[0].createdAt, rows[1].createdAt);
  assert.equal(rows[0].balanceAfterCents, balance(c, juan.id));
  for (let i = 0; i < rows.length - 1; i += 1) assert.equal(rows[i].balanceAfterCents, rows[i + 1].balanceAfterCents + rows[i].amountCents);
});

test('devolver de una venta a crédito con descuento al total baja lo devuelto con su parte del descuento', async (t) => {
  const c = await shop(t);
  const juan = c.customer();
  // 4 pastillas, L 400.00 con 10 % al total: L 360.00, todo a crédito.
  const sale = ok(c.sell(juan.id, 4, 0, { totalDiscount: { kind: 'percent', value: 1000 } })).sale;
  assert.equal(sale.credit.creditCents, 36000);
  const after = ok(
    c.call('sales.return', {
      id: uuid(),
      saleId: sale.id,
      reason: 'No las usó',
      lines: [{ saleLineId: sale.lines[0].id, quantityMilli: 1000 }],
    }),
  ).sale;
  assert.deepEqual([after.returns[0].refundCents, after.returns[0].creditCents], [9000, 9000]);
  assert.equal(balance(c, juan.id), 27000);
});
