import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, loginReady, PASSWORDS, preparedDb } from './helpers.js';
import { setTestMode } from '../../src/main/settings.js';
import { MAX_MONEY_CENTS } from '../../src/renderer/js/shared/money.js';
import { MAX_QUANTITY_MILLI } from '../../src/renderer/js/shared/quantity.js';

const VALID = {
  branchName: 'Sucursal Centro',
  expiryWarningDays: 60,
  expiryUrgentDays: 15,
  minQuantityMilli: 2500,
  fixedFundCents: 150050,
};

async function as(t, role) {
  const ctx = await preparedDb(t);
  const { user } =
    role === 'superadmin' ? await loginReady(ctx.sessions, 'moises', PASSWORDS.superadmin) : await loginReady(ctx.sessions, role);
  return { ...ctx, user };
}

const changeCount = (db) => db.prepare('SELECT change_count FROM branch_settings').pluck().get();
const updatedAt = (db) => db.prepare('SELECT updated_at FROM branch_settings').pluck().get();

test('al instalar: 90 y 30 días, y sin cantidad mínima ni fondo fijo', async (t) => {
  const { api } = await as(t, 'administrador');
  assert.deepEqual(api.call('settings.branch').value, {
    branchName: 'Principal',
    expiryWarningDays: 90,
    expiryUrgentDays: 30,
    minQuantityMilli: null,
    fixedFundCents: null,
  });
});

test('el administrador guarda la configuración y la auditoría guarda solo lo que cambió', async (t) => {
  const { db, api, user } = await as(t, 'administrador');
  const saved = api.call('settings.update', VALID);
  assert.equal(saved.ok, true, saved.message);
  assert.deepEqual(saved.value, VALID);
  assert.equal(api.call('settings.get').value.branchName, 'Sucursal Centro');

  const row = auditRows(db).at(-1);
  assert.equal(row.action, 'settings_updated');
  assert.equal(row.user_id, user.id);
  assert.equal(row.entity, 'branch_settings');
  assert.equal(row.branch_name, 'Sucursal Centro');
  assert.deepEqual(JSON.parse(row.before_value), {
    branchName: 'Principal',
    expiryWarningDays: 90,
    expiryUrgentDays: 30,
    minQuantityMilli: null,
    fixedFundCents: null,
  });
  assert.deepEqual(JSON.parse(row.after_value), VALID);

  api.call('settings.update', { ...VALID, fixedFundCents: 0, branchName: '  Sucursal   Centro ' });
  const second = auditRows(db).at(-1);
  assert.deepEqual(JSON.parse(second.before_value), { fixedFundCents: 150050 });
  assert.deepEqual(JSON.parse(second.after_value), { fixedFundCents: 0 });
});

test('guardar sin cambios no escribe ni deja fila en la auditoría', async (t) => {
  const { db, api } = await as(t, 'administrador');
  api.call('settings.update', VALID);
  const rows = auditRows(db).length;
  const count = changeCount(db);
  assert.deepEqual(api.call('settings.update', VALID).value, VALID);
  assert.equal(auditRows(db).length, rows);
  assert.equal(changeCount(db), count);
});

test('el ancho del ticket ya no se guarda desde la configuración: va con la impresora', async (t) => {
  const { db, api } = await as(t, 'administrador');
  assert.equal(api.call('settings.update', { ...VALID, ticketWidthMm: 58 }).ok, true);
  assert.equal(db.prepare('SELECT ticket_width_mm FROM branch_settings').pluck().get(), 80);
});

test('la cantidad mínima y el fondo fijo pueden quedar sin definir, también después de tener valor', async (t) => {
  const { db, api } = await as(t, 'administrador');
  const first = api.call('settings.update', { ...VALID, minQuantityMilli: null, fixedFundCents: null });
  assert.equal(first.ok, true, first.message);
  assert.equal(first.value.minQuantityMilli, null);
  assert.equal(first.value.fixedFundCents, null);

  api.call('settings.update', VALID);
  const cleared = api.call('settings.update', { ...VALID, minQuantityMilli: null, fixedFundCents: null });
  assert.equal(cleared.ok, true, cleared.message);
  assert.deepEqual(api.call('settings.branch').value, { ...VALID, minQuantityMilli: null, fixedFundCents: null });
  const row = auditRows(db).at(-1);
  assert.deepEqual(JSON.parse(row.before_value), { minQuantityMilli: 2500, fixedFundCents: 150050 });
  assert.deepEqual(JSON.parse(row.after_value), { minQuantityMilli: null, fixedFundCents: null });
});

test('un cambio real sube change_count en 1 y pone la hora del cambio en updated_at', async (t) => {
  const { db, api } = await as(t, 'administrador');
  const count = changeCount(db);
  assert.equal(api.call('settings.update', VALID).ok, true);
  assert.equal(changeCount(db), count + 1);
  assert.equal(updatedAt(db), auditRows(db).at(-1).occurred_at);
});

test('la fila de auditoría de un cambio de nombre guarda el nombre nuevo de la sucursal', async (t) => {
  const { db, api } = await as(t, 'administrador');
  api.call('settings.update', { ...VALID, branchName: 'Sucursal Norte' });
  const row = auditRows(db).at(-1);
  assert.equal(row.branch_name, 'Sucursal Norte');
  assert.deepEqual(JSON.parse(row.before_value), {
    branchName: 'Principal',
    expiryWarningDays: 90,
    expiryUrgentDays: 30,
    minQuantityMilli: null,
    fixedFundCents: null,
  });
});

test('la capa de datos rechaza cada valor fuera de rango y dice en qué campo', async (t) => {
  const { db, api } = await as(t, 'administrador');
  const cases = [
    [{ branchName: '   ' }, 'branchName', 'Ingresar el nombre de la sucursal.'],
    [{ branchName: 'x'.repeat(61) }, 'branchName', 'El nombre de la sucursal admite hasta 60 caracteres.'],
    [{ expiryWarningDays: 0 }, 'expiryWarningDays', /alerta amarilla .* de 1 a 365/],
    [{ expiryWarningDays: 366 }, 'expiryWarningDays', /alerta amarilla/],
    [{ expiryWarningDays: 60.5 }, 'expiryWarningDays', /alerta amarilla/],
    [{ expiryWarningDays: '60' }, 'expiryWarningDays', /alerta amarilla/],
    [{ expiryUrgentDays: 0 }, 'expiryUrgentDays', /alerta roja .* de 1 a 365/],
    [{ expiryUrgentDays: 60 }, 'expiryUrgentDays', 'Los días de la alerta roja tienen que ser menos que los de la amarilla.'],
    [{ expiryUrgentDays: 61 }, 'expiryUrgentDays', /menos que los de la amarilla/],
    [{ minQuantityMilli: 0 }, 'minQuantityMilli', 'La cantidad tiene que ser mayor que 0.'],
    [{ minQuantityMilli: 2.5 }, 'minQuantityMilli', /mayor que 0/],
    [{ minQuantityMilli: undefined }, 'minQuantityMilli', /mayor que 0/],
    [{ minQuantityMilli: MAX_QUANTITY_MILLI + 1 }, 'minQuantityMilli', 'La cantidad es demasiado grande.'],
    [{ minQuantityMilli: Number.MAX_SAFE_INTEGER }, 'minQuantityMilli', 'La cantidad es demasiado grande.'],
    [{ fixedFundCents: -1 }, 'fixedFundCents', 'El monto no puede ser negativo.'],
    [{ fixedFundCents: 10.5 }, 'fixedFundCents', /negativo/],
    [{ fixedFundCents: '0' }, 'fixedFundCents', /negativo/],
    [{ fixedFundCents: MAX_MONEY_CENTS + 1 }, 'fixedFundCents', 'El monto es demasiado grande. El máximo es L 999,999,999,999.99.'],
    [{ fixedFundCents: Number.MAX_SAFE_INTEGER }, 'fixedFundCents', /demasiado grande/],
  ];
  for (const [patch, field, message] of cases) {
    const response = api.call('settings.update', { ...VALID, ...patch });
    assert.equal(response.ok, false, JSON.stringify(patch));
    assert.equal(response.field, field, JSON.stringify(patch));
    if (message instanceof RegExp) assert.match(response.message, message);
    else assert.equal(response.message, message);
  }
  assert.equal(auditRows(db).filter((r) => r.action === 'settings_updated').length, 0);
  // Los bordes válidos sí se guardan.
  for (const patch of [
    { expiryWarningDays: 365, expiryUrgentDays: 364 },
    { expiryWarningDays: 2, expiryUrgentDays: 1 },
    { minQuantityMilli: 1, fixedFundCents: 0 },
    { minQuantityMilli: MAX_QUANTITY_MILLI, fixedFundCents: MAX_MONEY_CENTS },
  ]) {
    assert.equal(api.call('settings.update', { ...VALID, ...patch }).ok, true, JSON.stringify(patch));
  }
});

test('el cajero no lee ni cambia la configuración; el superadmin la cambia sin dejar filas', async (t) => {
  const cashier = await as(t, 'cajero');
  for (const name of ['settings.branch', 'settings.update']) {
    assert.equal(cashier.api.call(name, VALID).code, 'forbidden', name);
  }
  assert.equal(cashier.api.call('settings.branch').code, 'forbidden');
  assert.equal(cashier.db.prepare('SELECT branch_name FROM branch_settings').pluck().get(), 'Principal');

  const superadmin = await as(t, 'superadmin');
  const rows = auditRows(superadmin.db).length;
  assert.equal(superadmin.api.call('settings.update', VALID).ok, true);
  assert.equal(superadmin.api.call('settings.branch').value.fixedFundCents, 150050);
  assert.equal(auditRows(superadmin.db).length, rows);
});

test('la base rechaza por su cuenta valores fuera de rango', async (t) => {
  const { db } = await preparedDb(t);
  for (const sql of [
    'UPDATE branch_settings SET expiry_warning_days = 0',
    'UPDATE branch_settings SET expiry_urgent_days = 366',
    'UPDATE branch_settings SET min_quantity_milli = 0',
    'UPDATE branch_settings SET fixed_fund_cents = -1',
    'UPDATE branch_settings SET ticket_width_mm = 57',
    'UPDATE branch_settings SET ticket_width_mm = 81',
    "UPDATE branch_settings SET fixed_fund_cents = '1.5'",
    "UPDATE branch_settings SET printer_name = ''",
    `UPDATE branch_settings SET printer_name = '${'x'.repeat(201)}'`,
  ]) {
    assert.throws(() => db.prepare(sql).run(), /CHECK|cannot store/, sql);
  }
});

test('modo pruebas: la computadora se prepara en modo pruebas y solo el superadmin lo ve y lo cambia', async (t) => {
  const { api, db } = await as(t, 'superadmin');
  assert.deepEqual(api.call('settings.testMode').value, { testMode: true });
  const before = changeCount(db);
  assert.deepEqual(api.call('settings.setTestMode', { testMode: false }).value, { testMode: false });
  assert.equal(changeCount(db), before + 1);
  assert.deepEqual(api.call('settings.testMode').value, { testMode: false });
  assert.equal(auditRows(db).filter((row) => row.action !== 'user_created').length, 0);
  assert.equal(api.call('settings.setTestMode', { testMode: 'no' }).ok, false);
  assert.deepEqual(api.call('settings.testMode').value, { testMode: false });
});

test('modo pruebas: la hora del cambio sale del reloj que recibe', async (t) => {
  const { db } = await preparedDb(t);
  setTestMode(db, { testMode: false }, { now: () => new Date('2026-03-01T18:30:00Z') });
  assert.equal(updatedAt(db), '2026-03-01T18:30:00.000Z');
});

for (const role of ['administrador', 'cajero']) {
  test(`modo pruebas: el ${role} no lo puede leer ni cambiar`, async (t) => {
    const { api, db } = await as(t, role);
    assert.equal(api.call('settings.testMode').ok, false);
    assert.equal(api.call('settings.setTestMode', { testMode: false }).ok, false);
    assert.equal(db.prepare('SELECT test_mode FROM branch_settings').pluck().get(), 1);
  });
}
