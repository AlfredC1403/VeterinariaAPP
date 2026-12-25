import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MINUTES, SESSION_EXPIRED } from '../../src/main/auth/sessions.js';
import { verifyPassword } from '../../src/main/auth/password.js';
import { can, PERMISSIONS } from '../../src/renderer/js/shared/permissions.js';
import { ok } from './cloud-helpers.js';
import { PASSWORDS } from './helpers.js';
import { cloneShop, dump, PENDING, request, securityShop, SUPERADMIN, writeNames } from './security-fixture.js';

// Permisos de cada puesto escritos a mano desde el plan, no desde la tabla que se prueba.
const CASHIER = [
  'business.view',
  'sales.create',
  'sales.void',
  'sales.return',
  'credit.pay',
  'customers.manage',
  'products.manage',
  'inventory.entry',
  'inventory.adjust',
  'inventory.void',
  'cash.open',
  'cash.close',
  'cash.withdraw',
  // Decisión 15: el cajero también reabre un cierre.
  'cash.reopen',
  'tickets.print',
  // Decisiones de la Fase 8: el cajero elige la impresora.
  'printer.manage',
  // Decisión 12: el cajero ve los reportes igual que el administrador.
  'reports.view',
];
const GRANTS = {
  cajero: new Set(CASHIER),
  // Decisión 12: lo que solo hace el administrador son usuarios y configuración; Fase 2: la auditoría la consulta él.
  administrador: new Set([...CASHIER, 'users.view', 'users.manage', 'audit.view', 'settings.manage']),
  // Fase 2 y Fase 8: el superadmin consulta, maneja herramientas técnicas, la configuración y la impresora.
  superadmin: new Set([
    'business.view',
    'reports.view',
    'users.view',
    'audit.view',
    'settings.manage',
    'tools.technical',
    'printer.manage',
    'tickets.print',
  ]),
};

// Plan, Fase 2: vender, cobrar, abonar, anular, devolver, registrar mercadería, ajustar, abrir o cerrar caja, y crear o
// cambiar productos, precios, clientes y usuarios.
const BUSINESS_WRITE =
  /^(sales|credit|customers|products|saleUnits|services|categories|units|inventory|cash|users)\.(create|update|setActive|rename|void|return|pay|voidPayment|entry|entries|adjust|open|close|withdraw|voidWithdrawal|reopen|resetPassword)$/;
// Plan, Fase 2: el cajero no abre usuarios ni configuración, ni llamando directo a la capa de datos.
const CASHIER_DENIED = /^(users|audit|cloud)\.|^settings\.(branch|update|testMode|setTestMode)$/;

const ROLES = ['sin sesión', 'clave inicial', 'cajero', 'administrador', SUPERADMIN];

async function enter(c, role) {
  c.sessions.logout();
  if (role === 'sin sesión') return null;
  const [username, password] = role === 'clave inicial' ? [PENDING.username, PENDING.password] : [role, c.passwords[role]];
  return (await c.sessions.login({ username, password })).user;
}

function expectedRejection(access, user) {
  if (access === 'public') return null;
  if (!user) return 'session_closed';
  if (access === 'session') return null;
  if (user.mustChangePassword) return 'must_change_password';
  return GRANTS[user.role].has(access) ? null : 'forbidden';
}

test('la tabla de permisos da a cada puesto exactamente lo que dice el plan', async (t) => {
  for (const [role, expected] of Object.entries(GRANTS)) {
    assert.deepEqual(new Set(PERMISSIONS.filter((p) => can({ role, active: true }, p))), expected, role);
    assert.deepEqual(
      PERMISSIONS.filter((p) => can({ role, active: false }, p)),
      [],
      `${role} desactivado`,
    );
  }
  const c = await securityShop(t);
  const names = c.api.names();
  assert.ok(names.length > 60, `solo ${names.length} funciones`);
  for (const name of names) {
    const access = c.api.accessOf(name);
    assert.ok(access === 'public' || access === 'session' || PERMISSIONS.includes(access), `${name}: acceso ${access}`);
  }
  const writes = names.filter((name) => BUSINESS_WRITE.test(name));
  assert.ok(writes.length >= 35, `solo ${writes.length} funciones del negocio`);
  for (const name of writes) assert.equal(GRANTS.superadmin.has(c.api.accessOf(name)), false, `el superadmin puede ${name}`);
  const cashierDenied = names.filter((name) => CASHIER_DENIED.test(name));
  assert.ok(cashierDenied.length >= 10, `solo ${cashierDenied.length} funciones de usuarios y configuración`);
  for (const name of cashierDenied) assert.equal(GRANTS.cajero.has(c.api.accessOf(name)), false, `el cajero puede ${name}`);
  // La auditoría solo se consulta: no hay función que la cambie.
  assert.deepEqual(names.filter((name) => name.startsWith('audit.')).sort(), ['audit.list', 'audit.options']);
});

test('matriz: cada función y cada rol; lo permitido responde bien y lo prohibido se rechaza sin dejar nada escrito', async (t) => {
  const c = await securityShop(t);
  const writes = writeNames(c);
  for (const role of ROLES) {
    const shop = cloneShop(c);
    const user = await enter(shop, role);
    for (const name of shop.api.names()) {
      const access = shop.api.accessOf(name);
      const code = expectedRejection(access, user);
      const { args, before } = request(c, name);
      if (code) {
        const start = dump(shop.db);
        const response = await shop.api.call(name, args);
        assert.deepEqual([response.ok, response.code], [false, code], `${role} ${name}: ${response.message}`);
        assert.deepEqual(dump(shop.db), start, `${role} ${name} dejó algo escrito`);
        continue;
      }
      // Las funciones públicas y las de la propia sesión tienen sus pruebas aparte.
      if (!PERMISSIONS.includes(access)) continue;
      if (!writes.has(name) && !before) {
        const response = await shop.api.call(name, args);
        assert.equal(response.ok, true, `${role} ${name}: ${response.message}`);
        continue;
      }
      const copy = cloneShop(c);
      await enter(copy, role);
      if (before) {
        await before(async (n, a) => ok(await copy.api.call(n, a)), copy.clock);
        await enter(copy, role);
      }
      const start = dump(copy.db);
      const response = await copy.api.call(name, args);
      assert.equal(response.ok, true, `${role} ${name}: ${response.message}`);
      if (writes.has(name)) assert.notDeepEqual(dump(copy.db), start, `${role} ${name} no cambió nada`);
      assert.deepEqual(copy.logged, [], `${role} ${name}`);
      copy.db.close();
    }
    // Ningún rechazo es un error inesperado: no quedó nada en el log de errores.
    assert.deepEqual(shop.logged, [], role);
    shop.db.close();
  }
});

test('sin sesión, las funciones públicas no cambian datos del negocio', async (t) => {
  const c = await securityShop(t);
  const before = dump(c.db);
  for (const name of c.api.names().filter((n) => c.api.accessOf(n) === 'public')) await c.api.call(name, {});
  const after = dump(c.db);
  // errors.report escribe en el log de errores a propósito, y un tema no válido también deja su línea.
  delete before.error_log;
  delete after.error_log;
  assert.deepEqual(after, before);
});

test('la sesión vence a los 15 minutos sin uso y un pedido después no guarda nada', async (t) => {
  const c = await securityShop(t);
  await enter(c, 'cajero');
  c.clock.advance(IDLE_MINUTES - 1);
  ok(c.api.call('cash.status'));
  c.clock.advance(IDLE_MINUTES - 1);
  ok(c.api.call('session.touch'));
  c.clock.advance(IDLE_MINUTES + 1);
  const before = dump(c.db);
  const response = c.api.call('sales.create', request(c, 'sales.create').args);
  assert.deepEqual([response.ok, response.code, response.message], [false, 'session_closed', SESSION_EXPIRED]);
  assert.equal(c.api.call('session.status').value.user, null);
  const after = dump(c.db);
  const audit = after.audit_log.slice(before.audit_log.length);
  assert.deepEqual(
    audit.map((r) => [r.action, r.username]),
    [['session_expired', 'cajero']],
  );
  // El cierre por inactividad queda en la auditoría y en la lista de cambios del respaldo; nada más cambia.
  assert.deepEqual(
    after.cloud_backup_changes.slice(before.cloud_backup_changes.length).map((r) => r.table_name),
    ['audit_log'],
  );
  for (const table of ['audit_log', 'cloud_backup_changes']) {
    delete before[table];
    delete after[table];
  }
  assert.deepEqual(after, before);
});

test('las claves se guardan con scrypt, con sal distinta, y ninguna respuesta de la API las devuelve', async (t) => {
  const c = await securityShop(t);
  const rows = c.db.prepare("SELECT username, password_hash FROM users WHERE role != 'soporte'").all();
  const salts = new Set();
  for (const { username, password_hash: hash } of rows) {
    const [scheme, n, r, p, salt, key] = hash.split('$');
    assert.equal(scheme, 'scrypt', username);
    assert.ok(Number(n) >= 16384 && Number(r) >= 8 && Number(p) >= 1, username);
    assert.equal(Buffer.from(salt, 'base64').length, 16);
    assert.equal(Buffer.from(key, 'base64').length, 64);
    salts.add(salt);
  }
  assert.equal(salts.size, rows.length);
  assert.equal(await verifyPassword(c.passwords.cajero, rows.find((r) => r.username === 'cajero').password_hash), true);
  assert.equal(await verifyPassword('otra-clave', rows.find((r) => r.username === 'cajero').password_hash), false);

  const secrets = [...Object.values(c.passwords), ...Object.values(PASSWORDS), PENDING.password, ...rows.map((r) => r.password_hash)];
  const { audit_log: audit, error_log: errors } = dump(c.db);
  const database = JSON.stringify(audit) + JSON.stringify(errors);
  for (const secret of secrets) assert.ok(!database.includes(secret), 'una clave quedó en la auditoría o en el log');

  // Cada función, pedida por cada rol con su ejemplo, en una copia: ninguna respuesta lleva una clave ni un hash.
  const skip = new Set(['session.login', 'session.logout', 'session.changePassword', 'setup.run']);
  for (const role of ['cajero', 'administrador', SUPERADMIN]) {
    const copy = cloneShop(c);
    await enter(copy, role);
    for (const name of copy.api.names().filter((n) => !skip.has(n))) {
      const text = JSON.stringify(await copy.api.call(name, request(c, name).args));
      assert.doesNotMatch(text, /scrypt\$|password_?hash/i, `${role} ${name}`);
      for (const secret of secrets) assert.ok(!text.includes(secret), `${role} ${name} devolvió una clave`);
      if (role !== SUPERADMIN) {
        assert.doesNotMatch(text, new RegExp(`"${SUPERADMIN}"|superadmin`, 'i'), `${role} ${name} muestra al superadmin`);
      }
    }
    copy.db.close();
  }
});

test('el superadmin no aparece en usuarios ni en la auditoría, aunque use la configuración y la impresora', async (t) => {
  const c = await securityShop(t);
  await c.api.call('session.login', { username: SUPERADMIN, password: 'clave-equivocada' });
  await enter(c, SUPERADMIN);
  ok(c.api.call('settings.update', { ...c.branch, expiryWarningDays: 45 }));
  ok(await c.api.call('printer.update', { printerName: null, ticketWidthMm: 58 }));
  ok(c.api.call('settings.setTestMode', { testMode: false }));
  const superadminId = c.db.prepare("SELECT id FROM users WHERE role = 'superadmin'").pluck().get();
  assert.equal(c.db.prepare('SELECT count(*) FROM audit_log WHERE user_id = ?').pluck().get(superadminId), 0);
  // Ni con SQL directo la auditoría acepta una fila a nombre del superadmin.
  assert.throws(
    () =>
      c.db
        .prepare("INSERT INTO audit_log (occurred_at, user_id, action) VALUES ('2026-11-15T15:00:00.000Z', ?, 'login')")
        .run(superadminId),
    /El superadmin no deja auditoría/,
  );

  for (const role of ['administrador', SUPERADMIN]) {
    await enter(c, role);
    const users = ok(c.api.call('users.list', { status: 'all', pageSize: 50 }));
    assert.ok(users.rows.length >= 3);
    assert.ok(
      users.rows.every((u) => ['cajero', 'administrador'].includes(u.role) && u.username !== SUPERADMIN),
      role,
    );
    const audit = ok(c.api.call('audit.list', { pageSize: 50 }));
    assert.ok(audit.total > 0);
    assert.doesNotMatch(JSON.stringify(audit), new RegExp(SUPERADMIN, 'i'));
    assert.ok(audit.rows.every((r) => r.userId !== superadminId));
    const options = ok(c.api.call('audit.options'));
    assert.ok(options.users.every((u) => u.id !== superadminId && u.username !== SUPERADMIN));
  }
});

test('la auditoría no se cambia ni se borra con UPDATE o DELETE escritos a mano', async (t) => {
  const c = await securityShop(t);
  const before = dump(c.db).audit_log;
  assert.ok(before.length > 5);
  for (const sql of [
    "UPDATE audit_log SET action = 'logout'",
    'UPDATE audit_log SET before_value = NULL WHERE id = 1',
    'DELETE FROM audit_log',
    'DELETE FROM audit_log WHERE id = 1',
    "INSERT INTO audit_log (id, occurred_at, action) VALUES (1, 'x', 'login') ON CONFLICT (id) DO UPDATE SET action = 'logout'",
  ]) {
    assert.throws(() => c.db.prepare(sql).run(), /La auditoría no se puede (cambiar|borrar|reemplazar)/, sql);
  }
  assert.deepEqual(dump(c.db).audit_log, before);
});
