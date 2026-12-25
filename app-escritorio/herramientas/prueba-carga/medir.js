// Fase 13, prueba de carga: mide en una copia de la base de generar.js lo que usa la sucursal y lo compara con el
// criterio del plan. Sale con 1 si algo pasa su límite y con 2 si no pudo medir. El PDF de los reportes queda fuera:
// lo arma Electron; se mide la descarga en Excel.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/main/db/database.js';
import { startBackgroundCheckpoints } from '../../src/main/db/checkpoints.js';
import { downloadReport } from '../../src/main/report-download.js';
import { REPORTS } from '../../src/renderer/js/shared/reports.js';
import { DEFAULT_TIME_ZONE, formatDate, todayLocal } from '../../src/renderer/js/shared/format.js';
import { localDayStart } from '../../src/renderer/js/shared/dates.js';
import { addDays, addMonths, addYears, fromIso, toIso } from '../../src/renderer/js/shared/calendar.js';
import { UsageError, openApi, readOptions, runTool, saleTotal } from './comun.js';

const USAGE = 'Uso: node herramientas/prueba-carga/medir.js --base <archivo.db> [--veces 20] [--base-chica]';
const PASSWORD = 'clave-carga-1-nueva';
const LIMITS = { sale: 1000, monthReport: 3000, yearReport: 10_000 };
// Tamaño mínimo de la base del plan. --base-chica mide una más chica, como la de la prueba de integración.
const PLAN_SIZE = { sales: 300_000, products: 500, customers: 300 };
const PAGE_SIZE = 25;
// El WAL hace checkpoint cada 1000 páginas, unas 25 ventas: con 60 la medición del cobro incluye al menos dos, como
// pasa en la sucursal.
const MIN_SALES = 60;

const count = (db, sql) => db.prepare(sql).pluck().get();
const n = (value) => value.toLocaleString('en-US');

async function measureAll(db, dir, times, smallAllowed) {
  const size = {
    sales: count(db, 'SELECT count(*) FROM sales'),
    products: count(db, "SELECT count(*) FROM items WHERE kind = 'product'"),
    customers: count(db, 'SELECT count(*) FROM customers'),
  };
  if (size.sales === 0) throw new UsageError('La base no tiene ventas. Medir la base que arma generar.js.');
  if (!smallAllowed && Object.keys(PLAN_SIZE).some((k) => size[k] < PLAN_SIZE[k])) {
    throw new UsageError(
      `La base tiene ${n(size.sales)} ventas, ${n(size.products)} productos y ${n(size.customers)} clientes; el plan pide al menos ` +
        `${n(PLAN_SIZE.sales)} ventas, ${n(PLAN_SIZE.products)} productos y ${n(PLAN_SIZE.customers)} clientes. Medir la base que ` +
        'arma generar.js con los valores de siempre, o agregar --base-chica para medir una base de prueba.',
    );
  }
  // El día siguiente a la última venta, a las 09:00 en Honduras (RD-36).
  const lastDay = formatDate(count(db, 'SELECT max(created_at) FROM sales'));
  const today = toIso(addDays(fromIso(lastDay), 1));
  let time = localDayStart(today).getTime() + 9 * 60 * 60_000;
  const now = () => new Date(time);
  const { sessions, call } = openApi(db, now);
  const { user } = await sessions.login({ username: 'cajero', password: PASSWORD });
  call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });

  const rows = [];
  // Peor tiempo y mediana de varias repeticiones, en milisegundos.
  async function measure(name, limit, run, repeat = times) {
    const took = [];
    for (let i = 0; i < repeat; i++) {
      const start = process.hrtime.bigint();
      await run(i);
      took.push(Number(process.hrtime.bigint() - start) / 1e6);
      time += 1000;
    }
    took.sort((a, b) => a - b);
    const mid = took.length / 2;
    const median = took.length % 2 ? took[Math.floor(mid)] : (took[mid - 1] + took[mid]) / 2;
    rows.push({ name, worst: took.at(-1), median, limit });
  }
  const lastPage = (total) => Math.max(1, Math.ceil(total / PAGE_SIZE));

  const words = ['mel', 'P-0250', 'concentrado 4', 'vitaminas', 'jer', 'S-01', 'collar 49'];
  await measure('Buscar producto', LIMITS.sale, (i) => call('sales.search', { search: words[i % words.length] }));

  const sellable = call('sales.search', { search: 'P-0' }).rows.filter((r) => r.kind === 'product');
  await measure(
    'Cobrar una venta de 3 productos',
    LIMITS.sale,
    (i) => {
      const lines = [0, 1, 2].map((k) => {
        const p = sellable[(i * 3 + k) % sellable.length];
        return { itemId: p.id, saleUnitId: null, quantityMilli: 1000, priceCents: p.priceCents, discount: null };
      });
      call('sales.create', {
        id: crypto.randomUUID(),
        lines,
        totalDiscount: null,
        payments: [{ method: 'cash', amountCents: saleTotal(lines) }],
        cashReceivedCents: null,
      });
    },
    Math.max(times, MIN_SALES),
  );
  await measure('Inicio: vendido hoy, caja y alertas', LIMITS.sale, () => {
    call('sales.summary');
    call('cash.status');
    call('inventory.summary');
  });
  await measure('Inventario, primera página', LIMITS.sale, () => call('inventory.list', { page: 1, pageSize: PAGE_SIZE }));
  await measure('Detalle de un producto', LIMITS.sale, (i) => call('inventory.get', { id: sellable[i % sellable.length].id }));
  await measure('Kardex de un producto', LIMITS.sale, (i) =>
    call('inventory.kardex', { itemId: sellable[i % sellable.length].id, page: 1, pageSize: PAGE_SIZE }),
  );
  const busiest = db
    .prepare('SELECT item_id AS id, count(*) AS n FROM inventory_operations GROUP BY item_id ORDER BY n DESC LIMIT 1')
    .get();
  await measure('Kardex del producto con más movimientos, última página', LIMITS.sale, () =>
    call('inventory.kardex', { itemId: busiest.id, page: lastPage(busiest.n), pageSize: PAGE_SIZE }),
  );
  await measure('Ventas registradas, primera página', LIMITS.sale, () => call('sales.list', { page: 1, pageSize: PAGE_SIZE }));
  const salesTotal = count(db, 'SELECT count(*) FROM sales');
  await measure('Ventas registradas, última página', LIMITS.sale, () =>
    call('sales.list', { page: lastPage(salesTotal), pageSize: PAGE_SIZE }),
  );
  await measure('Buscar una venta por número', LIMITS.sale, (i) =>
    call('sales.list', { search: String(1000 + i * 7919), page: 1, pageSize: PAGE_SIZE }),
  );
  // La búsqueda de ventas no filtra por cliente: un texto que no es número recorre todos los códigos.
  await measure('Buscar una venta con texto', LIMITS.sale, (i) =>
    call('sales.list', { search: `Cliente ${i + 1}`, page: 1, pageSize: PAGE_SIZE }),
  );
  const saleIds = db.prepare('SELECT id FROM sales ORDER BY random() LIMIT ?').pluck().all(times);
  await measure('Detalle de una venta', LIMITS.sale, (i) => call('sales.get', { id: saleIds[i % saleIds.length] }));
  await measure('Clientes con crédito', LIMITS.sale, () => call('customers.list', { page: 1, pageSize: PAGE_SIZE }));
  await measure('Buscar un cliente', LIMITS.sale, (i) => call('customers.search', { search: `cliente ${((i * 37) % 300) + 1}` }));
  const regular = db
    .prepare('SELECT customer_id AS id, count(*) AS n FROM customer_movements GROUP BY customer_id ORDER BY n DESC LIMIT 1')
    .get();
  if (regular) {
    await measure('Historial del cliente con más movimientos, primera página', LIMITS.sale, () =>
      call('customers.history', { customerId: regular.id, page: 1, pageSize: PAGE_SIZE }),
    );
    await measure('Historial del cliente con más movimientos, última página', LIMITS.sale, () =>
      call('customers.history', { customerId: regular.id, page: lastPage(regular.n), pageSize: PAGE_SIZE }),
    );
  }

  const lastMonth = toIso(addMonths(fromIso(`${lastDay.slice(0, 7)}-01`), -1)).slice(0, 7);
  const year = { mode: 'range', from: toIso(addDays(addYears(fromIso(today), -1), 1)), to: todayLocal(DEFAULT_TIME_ZONE, now()) };
  // Los reportes tardan más: se repiten menos veces.
  const reportTimes = Math.max(1, Math.round(times / 5));
  for (const r of REPORTS) {
    const run = (period) => () => call('reports.get', { key: r.key, period });
    if (!r.periodic) {
      await measure(`Reporte ${r.title}`, LIMITS.monthReport, run(null), reportTimes);
      continue;
    }
    await measure(`Reporte ${r.title}, un mes`, LIMITS.monthReport, run({ mode: 'month', month: lastMonth }), reportTimes);
    await measure(`Reporte ${r.title}, un año`, LIMITS.yearReport, run(year), reportTimes);
  }
  const files = { chooseSavePath: () => path.join(dir, 'reporte') };
  const context = { files, logError: (entry) => console.error(entry), recheck: () => user, now, state: {} };
  for (const r of REPORTS) {
    const period = r.periodic ? year : null;
    await measure(
      `Excel ${r.title}${r.periodic ? ', un año' : ''}`,
      r.periodic ? LIMITS.yearReport : LIMITS.monthReport,
      () => downloadReport(db, { key: r.key, period, format: 'xlsx' }, context),
      reportTimes,
    );
  }
  return rows;
}

// Devuelve los milisegundos que tardó: en Windows ese tiempo muestra cuánto quedaba de la copia sin escribir.
function flushToDisk(file) {
  const fd = fs.openSync(file, 'r+');
  const start = process.hrtime.bigint();
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return Number(process.hrtime.bigint() - start) / 1e6;
}

// Filas de cada tabla antes de medir: cobrar una venta agrega filas a la copia.
function baseSize(db) {
  const tables = ['sales', 'sale_lines', 'inventory_movements', 'customers', 'items', 'audit_log'];
  return tables.map((t) => `${t} ${n(count(db, `SELECT count(*) FROM ${t}`))}`).join(', ');
}

function print(size, flushMs, rows) {
  const lines = [];
  const out = (line) => {
    console.log(line);
    lines.push(line);
  };
  const ms = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 })} ms`;
  out(`Base: ${size}`);
  out(
    `Equipo: ${os.cpus()[0]?.model ?? 'sin dato'}, ${os.cpus().length} núcleos, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.platform()}`,
  );
  out(`Copia escrita al disco en ${ms(flushMs)}`);
  out('');
  out('| Qué se mide | Peor tiempo | Mediana | Límite | Resultado |');
  out('|---|---|---|---|---|');
  for (const r of rows)
    out(`| ${r.name} | ${ms(r.worst)} | ${ms(r.median)} | ${ms(r.limit)} | ${r.worst <= r.limit ? 'Pasa' : 'NO PASA'} |`);
  // En GitHub Actions la tabla queda también en el resumen de la corrida.
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

await runTool(USAGE, async () => {
  const values = readOptions(
    { base: { type: 'string' }, veces: { type: 'string', default: '20' }, 'base-chica': { type: 'boolean', default: false } },
    ['veces'],
  );
  if (!values.base || !fs.existsSync(values.base)) throw new UsageError('Falta --base con la base que armó generar.js.');
  // Se mide sobre una copia: la base generada queda igual para la próxima corrida.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-carga-'));
  let db;
  let checkpoints;
  try {
    const file = path.join(dir, 'base.db');
    fs.copyFileSync(values.base, file);
    // Sin esto, el primer fsync de la base (un checkpoint al cobrar) escribe al disco la copia entera recién hecha.
    const flushMs = flushToDisk(file);
    db = openDatabase(file);
    // Como en el programa: el checkpoint del WAL corre en su hilo y no dentro de un cobro.
    checkpoints = startBackgroundCheckpoints({ db, file, logError: (entry) => console.error(entry) });
    const size = baseSize(db);
    const rows = await measureAll(db, dir, values.veces, values['base-chica']);
    print(size, flushMs, rows);
    process.exitCode = rows.every((r) => r.worst <= r.limit) ? 0 : 1;
  } finally {
    await checkpoints?.stop();
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
