// Fase 13, prueba de carga: mide en una copia de la base de generar.js lo que usa la sucursal y lo compara con el
// criterio del plan. Sale con código 1 si algo pasa su límite.
// Uso: node herramientas/prueba-carga/medir.js --base <archivo.db> [--veces 20]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from '../../src/main/db/database.js';
import { createSessions } from '../../src/main/auth/sessions.js';
import { createApi } from '../../src/main/api.js';
import { REPORTS } from '../../src/renderer/js/shared/reports.js';
import { computeSale } from '../../src/renderer/js/shared/sales.js';

const { values } = parseArgs({ options: { base: { type: 'string' }, veces: { type: 'string', default: '20' } } });
if (!values.base || !fs.existsSync(values.base)) {
  console.error('Falta --base con la base que armó generar.js.');
  process.exit(2);
}
const TIMES = Number(values.veces);
const PASSWORD = 'clave-carga-1-nueva';
const LIMITS = { venta: 1000, reporteMes: 3000, reporteAno: 10_000 };

// Se mide sobre una copia: la base generada queda igual para la próxima corrida.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-carga-'));
const file = path.join(dir, 'base.db');
fs.copyFileSync(values.base, file);
const db = openDatabase(file);
const lastSale = new Date(db.prepare('SELECT max(created_at) FROM sales').pluck().get());
// El día siguiente a la última venta, a las 09:00 en Honduras.
let time = Date.UTC(lastSale.getUTCFullYear(), lastSale.getUTCMonth(), lastSale.getUTCDate() + 1, 15);
const now = () => new Date(time);
const sessions = createSessions({ db, now, idleMinutes: 10 ** 9 });
const api = createApi({ db, version: 'carga', logError: (entry) => console.error(entry), sessions, now });
const call = (name, args) => {
  const response = api.call(name, args);
  if (!response.ok) throw new Error(`${name}: ${response.message}`);
  return response.value;
};
await sessions.login({ username: 'cajero', password: PASSWORD });
call('cash.open', { id: crypto.randomUUID(), openingFundCents: 100_000 });

const rows = [];
// Peor tiempo de varias repeticiones, en milisegundos.
function measure(name, limit, run, times = TIMES) {
  let worst = 0;
  for (let i = 0; i < times; i++) {
    const start = process.hrtime.bigint();
    run(i);
    worst = Math.max(worst, Number(process.hrtime.bigint() - start) / 1e6);
    time += 1000;
  }
  rows.push({ name, worst, limit });
}

const counts = Object.fromEntries(
  ['sales', 'sale_lines', 'inventory_movements', 'customers', 'items', 'audit_log'].map((t) => [
    t,
    db.prepare(`SELECT count(*) FROM ${t}`).pluck().get(),
  ]),
);
const words = ['mel', 'P-0250', 'concentrado 4', 'vitaminas', 'jer', 'S-01', 'collar 49'];
measure('Buscar producto', LIMITS.venta, (i) => call('sales.search', { search: words[i % words.length] }));

const sellable = call('sales.search', { search: 'P-0' }).rows.filter((r) => r.kind === 'product');
measure('Cobrar una venta de 3 productos', LIMITS.venta, (i) => {
  const lines = [0, 1, 2].map((k) => {
    const p = sellable[(i * 3 + k) % sellable.length];
    return { itemId: p.id, saleUnitId: null, quantityMilli: 1000, priceCents: p.priceCents, discount: null };
  });
  const { total } = computeSale(
    lines.map((l) => ({ priceCents: l.priceCents, qtyMilli: l.quantityMilli, discount: null })),
    null,
  );
  call('sales.create', {
    id: crypto.randomUUID(),
    lines,
    totalDiscount: null,
    payments: [{ method: 'cash', amountCents: total }],
    cashReceivedCents: null,
  });
});
measure('Inicio: vendido hoy, caja y alertas', LIMITS.venta, () => {
  call('sales.summary');
  call('cash.status');
  call('inventory.summary');
});
measure('Inventario, primera página', LIMITS.venta, () => call('inventory.list', { page: 1, pageSize: 25 }));
measure('Detalle de un producto', LIMITS.venta, (i) => call('inventory.get', { id: sellable[i % sellable.length].id }));
measure('Kardex de un producto', LIMITS.venta, (i) =>
  call('inventory.kardex', { itemId: sellable[i % sellable.length].id, page: 1, pageSize: 25 }),
);
measure('Ventas registradas, primera página', LIMITS.venta, () => call('sales.list', { page: 1, pageSize: 25 }));
measure('Buscar una venta por número', LIMITS.venta, (i) => call('sales.list', { search: String(1000 + i * 7919), page: 1, pageSize: 25 }));
measure('Clientes con crédito', LIMITS.venta, () => call('customers.list', { page: 1, pageSize: 25 }));

const today = now().toISOString().slice(0, 10);
const month = new Date(Date.UTC(lastSale.getUTCFullYear(), lastSale.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
const yearFrom = new Date(Date.UTC(lastSale.getUTCFullYear() - 1, lastSale.getUTCMonth(), lastSale.getUTCDate() + 1))
  .toISOString()
  .slice(0, 10);
// Los reportes tardan más: se repiten menos veces.
const reportTimes = Math.max(1, Math.round(TIMES / 5));
for (const r of REPORTS) {
  const run = (period) => () => call('reports.get', { key: r.key, period });
  if (!r.periodic) {
    measure(`Reporte ${r.title}`, LIMITS.reporteMes, run(null), reportTimes);
    continue;
  }
  measure(`Reporte ${r.title}, un mes`, LIMITS.reporteMes, run({ mode: 'month', month }), reportTimes);
  measure(`Reporte ${r.title}, un año`, LIMITS.reporteAno, run({ mode: 'range', from: yearFrom, to: today }), reportTimes);
}

db.close();
fs.rmSync(dir, { recursive: true, force: true });
const lines = [];
const print = (line) => {
  console.log(line);
  lines.push(line);
};
const ms = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 1 : 0 })} ms`;
print(
  `Base: ${Object.entries(counts)
    .map(([t, n]) => `${t} ${n.toLocaleString('en-US')}`)
    .join(', ')}`,
);
print(
  `Equipo: ${os.cpus()[0]?.model ?? 'sin dato'}, ${os.cpus().length} núcleos, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.platform()}`,
);
print('');
print('| Qué se mide | Peor tiempo | Límite | Resultado |');
print('|---|---|---|---|');
for (const r of rows) print(`| ${r.name} | ${ms(r.worst)} | ${ms(r.limit)} | ${r.worst <= r.limit ? 'Pasa' : 'NO PASA'} |`);
// En GitHub Actions la tabla queda también en el resumen de la corrida.
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
process.exitCode = rows.every((r) => r.worst <= r.limit) ? 0 : 1;
