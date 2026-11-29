import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditRows, loginReady, openCashToday, PASSWORDS, preparedDb } from './helpers.js';
import {
  NO_PRINTER,
  NO_PRINTER_CODE,
  PRINT_FAILED,
  PRINTER_LIST_FAILED,
  printerMissing,
  printerNotInstalled,
} from '../../src/main/tickets.js';
import { plainLines, TICKET_WIDTH_PROBLEM } from '../../src/renderer/js/shared/ticket.js';

// Las referencias aprobadas del ticket. Con UPDATE_TICKETS=1 la prueba las vuelve a escribir, para revisarlas en el diff.
const REFERENCES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'tickets');
const THERMAL = 'Térmica de mostrador';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const uuid = () => crypto.randomUUID();
// Lo que dice el ticket, renglón por renglón, sin los estilos.
const jobLines = (job) => plainLines(job.rows);

// Impresora falsa: guarda lo que se le manda. fail hace que la impresión falle; installed, qué impresoras ve Windows.
function fakePrinter() {
  const printer = {
    installed: [{ name: THERMAL, isDefault: true }, { name: 'Microsoft Print to PDF' }],
    jobs: [],
    fail: null,
    listFails: false,
    async list() {
      if (printer.listFails) throw new Error('El servicio de impresión no responde');
      return printer.installed;
    },
    async print(job) {
      if (printer.fail) throw printer.fail;
      printer.jobs.push(job);
    },
  };
  return printer;
}

async function shop(t, username = 'cajero') {
  const printer = fakePrinter();
  const ctx = await preparedDb(t, { printer });
  const password = username === 'moises' ? PASSWORDS.superadmin : undefined;
  const { user } = await loginReady(ctx.sessions, username, password);
  const call = (name, args) => ctx.api.call(name, args);
  return { ...ctx, printer, user, call };
}

// Catálogo y existencias para vender, con la caja de hoy abierta (la abre el cajero).
function stock(c) {
  openCashToday(c.api);
  const medicinas = ok(c.call('categories.create', { name: 'Medicinas' }));
  const libra = ok(c.call('units.create', { name: 'libra' }));
  const pastilla = ok(c.call('units.create', { name: 'pastilla' }));
  const product = (args) =>
    ok(
      c.call('products.create', {
        categoryId: medicinas.id,
        unitId: pastilla.id,
        allowsFraction: false,
        tracksExpiry: false,
        costCents: 100,
        priceCents: 250,
        ...args,
      }),
    );
  const meloxicam = product({ code: 'MED-001', name: 'Meloxicam 15 mg' });
  const concentrado = product({
    code: 'ALI-001',
    name: 'Concentrado para cerdo de engorde, fase de crecimiento',
    unitId: libra.id,
    allowsFraction: true,
    costCents: 800,
    priceCents: 1050,
  });
  const saco = ok(
    c.call('saleUnits.create', { itemId: concentrado.id, name: 'Saco de 100 libras', factorMilli: 100000, priceCents: 95000 }),
  ).saleUnits[0];
  const consulta = ok(c.call('services.create', { code: 'SER-001', name: 'Consulta', priceCents: 30000 }));
  for (const [item, quantityMilli] of [
    [meloxicam, 100000],
    [concentrado, 1000000],
  ]) {
    ok(c.call('inventory.entry', { id: uuid(), itemId: item.id, quantityMilli, unitCostCents: 100, expiresOn: null }));
  }
  return { meloxicam, concentrado, saco, consulta };
}

const line = (item, quantityMilli, extra = {}) => ({
  itemId: item.id,
  saleUnitId: null,
  quantityMilli,
  priceCents: item.priceCents,
  discount: null,
  ...extra,
});

function sell(c, lines, extra) {
  return ok(c.call('sales.create', { id: uuid(), lines, totalDiscount: null, cashReceivedCents: null, ...extra })).sale;
}

function compareWithReference(name, lines) {
  const file = path.join(REFERENCES, `${name}.txt`);
  const text = `${lines.join('\n')}\n`;
  if (process.env.UPDATE_TICKETS === '1') fs.writeFileSync(file, text);
  // En Windows git puede sacar la referencia con CRLF.
  assert.equal(
    text,
    fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
    `El ticket ${name} cambió. Revisarlo y, si está bien, actualizar la referencia.`,
  );
}

test('al instalar no hay impresora y el papel es de 80 mm', async (t) => {
  const c = await shop(t);
  assert.deepEqual(ok(c.call('printer.get')), { printerName: null, ticketWidthMm: 80, branchName: 'Principal' });
  assert.deepEqual(ok(await c.call('printer.list')), {
    printers: [
      { name: THERMAL, isDefault: true },
      { name: 'Microsoft Print to PDF', isDefault: false },
    ],
  });
});

test('el cajero elige la impresora y el ancho; la auditoría guarda solo lo que cambió', async (t) => {
  const c = await shop(t);
  const saved = ok(await c.call('printer.update', { printerName: ` ${THERMAL} `, ticketWidthMm: 58 }));
  assert.deepEqual(saved, { printerName: THERMAL, ticketWidthMm: 58, branchName: 'Principal' });
  const row = auditRows(c.db).at(-1);
  assert.deepEqual([row.action, row.entity, row.user_id], ['settings_updated', 'branch_settings', c.user.id]);
  assert.deepEqual(JSON.parse(row.before_value), { printerName: null, ticketWidthMm: 80 });
  assert.deepEqual(JSON.parse(row.after_value), { printerName: THERMAL, ticketWidthMm: 58 });

  const rows = auditRows(c.db).length;
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 58 }));
  assert.equal(auditRows(c.db).length, rows);

  // Sin impresora no se revisa la lista de Windows: se puede quitar aunque Windows no responda.
  c.printer.listFails = true;
  ok(await c.call('printer.update', { printerName: null, ticketWidthMm: 58 }));
  assert.deepEqual(JSON.parse(auditRows(c.db).at(-1).after_value), { printerName: null });
});

test('la capa de datos rechaza una impresora que Windows no tiene y un ancho fuera de rango', async (t) => {
  const c = await shop(t);
  const cases = [
    [{ printerName: 'Epson que no existe', ticketWidthMm: 80 }, 'printerName', printerNotInstalled('Epson que no existe')],
    [{ printerName: '   ', ticketWidthMm: 80 }, 'printerName', 'Elegir una impresora de la lista.'],
    [{ printerName: 5, ticketWidthMm: 80 }, 'printerName', 'Elegir una impresora de la lista.'],
    [{ printerName: 'x'.repeat(201), ticketWidthMm: 80 }, 'printerName', 'El nombre de la impresora admite hasta 200 caracteres.'],
    [{ printerName: THERMAL, ticketWidthMm: 57 }, 'ticketWidthMm', TICKET_WIDTH_PROBLEM],
    [{ printerName: THERMAL, ticketWidthMm: 81 }, 'ticketWidthMm', TICKET_WIDTH_PROBLEM],
    [{ printerName: THERMAL, ticketWidthMm: 70.5 }, 'ticketWidthMm', TICKET_WIDTH_PROBLEM],
    [{ printerName: THERMAL, ticketWidthMm: '80' }, 'ticketWidthMm', TICKET_WIDTH_PROBLEM],
    [{ printerName: THERMAL }, 'ticketWidthMm', TICKET_WIDTH_PROBLEM],
  ];
  for (const [args, field, message] of cases) {
    const response = await c.call('printer.update', args);
    assert.deepEqual([response.ok, response.field, response.message], [false, field, message], JSON.stringify(args));
  }
  assert.equal(auditRows(c.db).filter((r) => r.action === 'settings_updated').length, 0);
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 80 }));
});

test('con la impresora guardada desconectada se puede cambiar solo el ancho; otra que Windows no tiene, no', async (t) => {
  const c = await shop(t);
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 80 }));
  c.printer.installed = [{ name: 'Microsoft Print to PDF' }];
  assert.deepEqual(ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 58 })), {
    printerName: THERMAL,
    ticketWidthMm: 58,
    branchName: 'Principal',
  });
  assert.deepEqual(JSON.parse(auditRows(c.db).at(-1).after_value), { ticketWidthMm: 58 });
  // Sin tocar la impresora no hace falta la lista de Windows.
  c.printer.listFails = true;
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 70 }));
  c.printer.listFails = false;
  const other = await c.call('printer.update', { printerName: 'Epson nueva', ticketWidthMm: 70 });
  assert.deepEqual([other.ok, other.message], [false, printerNotInstalled('Epson nueva')]);
});

test('si Windows no da la lista de impresoras, la pantalla dice qué hacer y el detalle va al log', async (t) => {
  const c = await shop(t);
  c.printer.listFails = true;
  for (const response of [await c.call('printer.list'), await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 80 })]) {
    assert.deepEqual([response.ok, response.message], [false, PRINTER_LIST_FAILED]);
  }
  assert.equal(c.logged.length, 2);
  assert.match(c.logged[0].error.message, /no responde/);
});

test('el cajero, el administrador y el superadmin manejan la impresora; sin sesión no', async (t) => {
  for (const username of ['administrador', 'moises']) {
    const c = await shop(t, username);
    const rows = auditRows(c.db).length;
    ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 70 }));
    // Excepción a RD-33: el superadmin no deja filas en la auditoría.
    assert.equal(auditRows(c.db).length, username === 'moises' ? rows : rows + 1, username);
  }
  const c = await shop(t);
  c.sessions.logout();
  for (const name of ['printer.get', 'printer.list', 'printer.update', 'printer.test', 'tickets.print']) {
    const response = await c.call(name, {});
    assert.equal(response.code, 'session_closed', name);
  }
});

test('sin impresora la venta se guarda y no se intenta imprimir; reimprimir avisa que falta elegirla', async (t) => {
  const c = await shop(t);
  const { meloxicam } = stock(c);
  const sale = sell(c, [line(meloxicam, 2000)], { payments: [{ method: 'cash', amountCents: 500 }] });
  assert.deepEqual(ok(await c.call('tickets.print', { saleId: sale.id, whenConfigured: true })), { printed: false });
  const response = await c.call('tickets.print', { saleId: sale.id, reprint: true });
  assert.deepEqual([response.ok, response.code, response.message], [false, NO_PRINTER_CODE, NO_PRINTER]);
  const test = await c.call('printer.test');
  assert.deepEqual([test.ok, test.code], [false, NO_PRINTER_CODE]);
  assert.equal(c.printer.jobs.length, 0);
});

test('si la impresora falla o se desconecta, la venta queda guardada y se puede reimprimir', async (t) => {
  const c = await shop(t);
  const { meloxicam } = stock(c);
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 80 }));
  const sale = sell(c, [line(meloxicam, 2000)], { payments: [{ method: 'cash', amountCents: 500 }] });

  c.printer.fail = new Error('Printer is offline');
  const failed = await c.call('tickets.print', { saleId: sale.id, whenConfigured: true });
  assert.deepEqual([failed.ok, failed.message], [false, PRINT_FAILED]);
  assert.match(c.logged.at(-1).error.message, /offline/);
  assert.equal(c.logged.at(-1).screen, 'ticket');

  // Desconectada: Windows ya no la tiene en la lista.
  c.printer.fail = null;
  c.printer.installed = [{ name: 'Microsoft Print to PDF' }];
  const missing = await c.call('tickets.print', { saleId: sale.id, reprint: true });
  assert.deepEqual([missing.ok, missing.message], [false, printerMissing(THERMAL)]);
  assert.equal(c.printer.jobs.length, 0);

  // La venta sigue igual y, con la impresora de vuelta, sale la reimpresión.
  assert.equal(ok(c.call('sales.get', { id: sale.id })).status, 'active');
  c.printer.installed = [{ name: THERMAL }];
  assert.deepEqual(ok(await c.call('tickets.print', { saleId: sale.id, reprint: true })), { printed: true });
  assert.equal(c.printer.jobs.length, 1);
  assert.equal(c.printer.jobs[0].printerName, THERMAL);
  assert.match(jobLines(c.printer.jobs[0]).join('\n'), /\nReimpresión +2026-11-15 09:00\n/);
});

test('una venta que no existe no se imprime', async (t) => {
  const c = await shop(t);
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 80 }));
  for (const saleId of [uuid(), 'x', undefined]) {
    const response = await c.call('tickets.print', { saleId });
    assert.deepEqual([response.ok, response.message], [false, 'No se encontró la venta. Volver a Ventas registradas.']);
  }
  assert.equal(c.printer.jobs.length, 0);
});

test('el ticket de prueba lleva el título, quién lo pidió y el ancho guardado', async (t) => {
  const c = await shop(t);
  ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: 58 }));
  assert.deepEqual(ok(await c.call('printer.test')), { printed: true });
  const job = c.printer.jobs[0];
  assert.deepEqual([job.printerName, job.widthMm], [THERMAL, 58]);
  const lines = jobLines(job);
  assert.ok(lines.includes('        Ticket de prueba'));
  assert.ok(lines.includes(`Atendió${' '.repeat(19)}Cajero`));
  assert.ok(lines.every((l) => l.length <= 32));
});

test('el ticket de cada tipo de venta, a 80 y a 58 mm, coincide con su referencia aprobada', async (t) => {
  const c = await shop(t);
  const { meloxicam, concentrado, saco, consulta } = stock(c);
  const customer = ok(c.call('customers.create', { name: 'Juan Pérez Hernández', creditLimitCents: 500000 }));
  const sales = {
    'contado-efectivo': sell(c, [line(meloxicam, 3000)], {
      payments: [{ method: 'cash', amountCents: 750 }],
      cashReceivedCents: 1000,
    }),
    'pago-mixto-con-descuentos': sell(
      c,
      [
        line(meloxicam, 10000, { discount: { kind: 'percent', value: 1000 } }),
        line(concentrado, 1000, { saleUnitId: saco.id, priceCents: 95000, discount: { kind: 'amount', value: 5000 } }),
        line(consulta, 1000, { priceCents: 25000 }),
      ],
      {
        totalDiscount: { kind: 'percent', value: 500 },
        payments: [
          { method: 'cash', amountCents: 50000 },
          { method: 'card', amountCents: 30000 },
          { method: 'transfer', amountCents: 31387 },
        ],
        cashReceivedCents: 60000,
      },
    ),
    'fraccion-por-transferencia': sell(c, [line(concentrado, 2500)], { payments: [{ method: 'transfer', amountCents: 2625 }] }),
    'credito-con-parte-pagada': sell(c, [line(consulta, 1000), line(meloxicam, 4000)], {
      payments: [{ method: 'cash', amountCents: 10000 }],
      credit: { customerId: customer.id, overLimitAccepted: false },
    }),
    'credito-sin-pago': sell(c, [line(meloxicam, 2000)], {
      payments: [],
      credit: { customerId: customer.id, overLimitAccepted: false },
    }),
  };
  const voided = sell(c, [line(meloxicam, 1000)], { payments: [{ method: 'cash', amountCents: 250 }] });
  ok(c.call('sales.void', { id: uuid(), saleId: voided.id, reason: 'Se cobró dos veces' }));
  const returned = sell(c, [line(meloxicam, 4000)], { payments: [{ method: 'cash', amountCents: 1000 }] });
  ok(
    c.call('sales.return', {
      id: uuid(),
      saleId: returned.id,
      reason: 'Venía dañado',
      lines: [{ saleLineId: returned.lines[0].id, quantityMilli: 1000 }],
    }),
  );
  const voidedCredit = sell(c, [line(consulta, 1000)], {
    payments: [{ method: 'cash', amountCents: 10000 }],
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  ok(c.call('sales.void', { id: uuid(), saleId: voidedCredit.id, reason: 'El cliente no se llevó nada' }));
  const returnedCredit = sell(c, [line(meloxicam, 8000)], {
    payments: [],
    credit: { customerId: customer.id, overLimitAccepted: false },
  });
  ok(
    c.call('sales.return', {
      id: uuid(),
      saleId: returnedCredit.id,
      reason: 'Sobraron',
      lines: [{ saleLineId: returnedCredit.lines[0].id, quantityMilli: 2000 }],
    }),
  );
  const reprints = {
    'reimpresion-anulada': voided,
    'reimpresion-con-devolucion': returned,
    'reimpresion-credito-anulado': voidedCredit,
    'reimpresion-credito-con-devolucion': returnedCredit,
  };

  for (const width of [80, 58]) {
    ok(await c.call('printer.update', { printerName: THERMAL, ticketWidthMm: width }));
    for (const [name, sale] of Object.entries({ ...sales, ...reprints })) {
      c.printer.jobs = [];
      ok(await c.call('tickets.print', { saleId: sale.id, reprint: Object.hasOwn(reprints, name) }));
      const [job] = c.printer.jobs;
      assert.equal(job.widthMm, width);
      assert.ok(
        jobLines(job).every((l) => l.length <= (width === 80 ? 48 : 32)),
        `${name} a ${width} mm tiene un renglón más ancho que el papel`,
      );
      compareWithReference(`${name}-${width}mm`, jobLines(job));
    }
  }
});
