// Fase 14: la base de demostración de las capturas del manual, armada con una fecha y hora fijas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { demoClockProblem, reportMonth, seedDemo } from '../../herramientas/manual/datos-demo.js';
import { openApi } from '../../herramientas/prueba-carga/comun.js';
import { openDatabase } from '../../src/main/db/database.js';
import { migrate } from '../../src/main/db/migrate.js';
import { runSetup } from '../../src/main/auth/sessions.js';

// Las bases se cierran antes de borrar la carpeta: Windows no borra un archivo abierto.
function tempFile(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-manual-prueba-'));
  const open = [];
  t.after(() => {
    for (const db of open) db.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { file: path.join(dir, name), keep: (db) => (open.push(db), db) };
}

// Honduras está en UTC-6 todo el año.
const honduras = (date, time) => new Date(`${date}T${time}:00-06:00`);

test('las capturas se generan entre las 9:00 y las 23:30 de Honduras', () => {
  assert.match(demoClockProblem(honduras('2027-01-05', '08:59')), /Son las 8:59: .*desde las 9:00/);
  assert.equal(demoClockProblem(honduras('2027-01-05', '09:00')), null);
  assert.equal(demoClockProblem(honduras('2027-01-05', '23:30')), null);
  assert.match(demoClockProblem(honduras('2027-01-05', '23:31')), /Son las 23:31: .*mañana/);
});

test('los reportes por mes usan el mes de hace 15 días', () => {
  assert.equal(reportMonth(honduras('2027-01-14', '15:00')), '2026-12');
  assert.equal(reportMonth(honduras('2027-01-16', '15:00')), '2027-01');
  assert.equal(reportMonth(honduras('2026-12-30', '15:00')), '2026-12');
});

test('seedDemo no arma la base fuera del horario', async (t) => {
  await assert.rejects(seedDemo(tempFile(t, 'demo.db').file, { now: honduras('2027-01-05', '06:00') }), /desde las 9:00/);
});

test('la base de demostración: domingos cerrados, salida anulada arriba del mes, nada después de now', async (t) => {
  const { file, keep } = tempFile(t, 'demo.db');
  const now = honduras('2027-01-05', '15:00');
  const ids = await seedDemo(file, { now });
  assert.ok(ids.mixedSale.id);
  const db = keep(new Database(file, { readonly: true }));
  const all = (sql) => db.prepare(sql).all();

  const days = all('SELECT business_date FROM cash_sessions ORDER BY business_date').map((r) => r.business_date);
  assert.ok(days.every((d) => new Date(`${d}T12:00:00Z`).getUTCDay() !== 0));
  assert.equal(days.at(-1), '2027-01-05');

  const voided = all(
    `SELECT cs.business_date FROM cash_withdrawal_voids v JOIN cash_withdrawals w ON w.id = v.withdrawal_id
     JOIN cash_sessions cs ON cs.id = w.session_id`,
  );
  assert.equal(voided.length, 1);
  assert.equal(
    voided[0].business_date,
    days.find((d) => d.startsWith(reportMonth(now))),
  );

  const latest = all('SELECT max(occurred_at) AS at FROM audit_log')[0].at;
  assert.ok(new Date(latest) <= now, latest);

  assert.ok(all("SELECT 1 FROM sale_lines WHERE item_kind = 'service' AND unit_price_cents <> suggested_price_cents").length > 0);
  assert.ok(all("SELECT 1 FROM sale_payments WHERE method = 'card'").length > 0);
  const mixed = all(`SELECT method, amount_cents FROM sale_payments WHERE sale_id = '${ids.mixedSale.id}' ORDER BY id`);
  assert.deepEqual(
    mixed.map((p) => p.method),
    ['cash', 'transfer'],
  );
  assert.equal(mixed[0].amount_cents % 10_000, 0);

  const customers = all('SELECT phone, identity FROM customers');
  assert.ok(customers.every((c) => /^9900-01\d\d$/.test(c.phone) && c.identity === null));
  assert.deepEqual(all("SELECT 1 FROM categories WHERE name = 'Ferretería'"), []);
});

test('openApi responde al momento o con una promesa, y lanza el mensaje de la app', async (t) => {
  const temp = tempFile(t, 'api.db');
  const db = temp.keep(openDatabase(temp.file));
  migrate(db);
  const now = () => new Date('2027-01-05T21:00:00Z');
  await runSetup(
    db,
    {
      branchName: 'Principal',
      superadminUsername: 'moises',
      superadminPassword: 'clave-super-1',
      adminPassword: 'clave-admin-1',
      cashierPassword: 'clave-cajero-1',
    },
    { now },
  );
  db.prepare('UPDATE users SET must_change_password = 0').run();
  const { sessions, call } = openApi(db, now, 'demo');
  await sessions.login({ username: 'administrador', password: 'clave-admin-1' });
  assert.equal(call('app.info').version, 'demo');
  const pending = call('users.create', { fullName: 'Ana Torres', username: 'atorres', role: 'cajero', password: 'clave-demo-123' });
  assert.ok(pending instanceof Promise);
  assert.equal((await pending).username, 'atorres');
  await assert.rejects(
    call('users.create', { fullName: 'Ana Torres', username: 'atorres', role: 'cajero', password: 'clave-demo-123' }),
    /^Error: users.create: /,
  );
  assert.throws(() => call('categories.create', { name: '' }), /^Error: categories.create: /);
});
