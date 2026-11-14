import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateCorrectedOutput, allocateOutput, sortForOutput } from '../../src/domain/fefo.js';
import { PERMISSIONS, can, resolveBranch } from '../../src/domain/permissions.js';
import {
  ValidationError,
  cleanText,
  isIsoDate,
  isUuid,
  validatePassword,
  validateProduct,
  validateUser,
  validateOccurredAt,
} from '../../src/domain/validation.js';

const batch = (id, expiresOn, stock, createdAt = '2026-01-01T00:00:00Z') => ({ id, expiresOn, stock, createdAt });

test('FEFO: sale primero el lote que vence antes; sin vencimiento al final', () => {
  const sorted = sortForOutput([batch('c', null, 1), batch('b', '2027-01-01', 1), batch('a', '2026-12-01', 1)]);
  assert.deepEqual(
    sorted.map((b) => b.id),
    ['a', 'b', 'c'],
  );
});

test('FEFO: a igual vencimiento sale primero el lote más antiguo', () => {
  const sorted = sortForOutput([
    batch('nuevo', '2027-01-01', 1, '2026-05-01T00:00:00Z'),
    batch('viejo', '2027-01-01', 1, '2026-01-01T00:00:00Z'),
  ]);
  assert.deepEqual(
    sorted.map((b) => b.id),
    ['viejo', 'nuevo'],
  );
});

test('allocateOutput reparte entre lotes con decimales exactos', () => {
  const result = allocateOutput([batch('b', '2027-06-01', 20000), batch('a', '2026-11-25', 10500)], 12250);
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.allocations.map((a) => [a.batchId, a.quantity]),
    [
      ['a', 10500],
      ['b', 1750],
    ],
  );
});

test('allocateOutput ignora lotes sin existencia y rechaza si no alcanza', () => {
  const batches = [batch('vacío', '2026-01-01', 0), batch('negativo', '2026-02-01', -5), batch('ok', '2026-03-01', 1000)];
  assert.deepEqual(allocateOutput(batches, 1000).allocations, [{ batchId: 'ok', quantity: 1000, expiresOn: '2026-03-01' }]);
  assert.deepEqual(allocateOutput(batches, 1001), { ok: false, available: 1000 });
  assert.deepEqual(allocateOutput([], 1), { ok: false, available: 0 });
});

test('allocateCorrectedOutput vuelve a los lotes de la original y reparte solo el exceso por vencimiento', () => {
  const batches = [batch('pronto', '2026-12-01', 3000), batch('a', '2027-01-01', 2250), batch('b', '2027-06-01', 5000)];
  const previous = [
    { batchId: 'a', quantity: 2250 },
    { batchId: 'b', quantity: 1750 },
  ];
  const pick = (q) => allocateCorrectedOutput(batches, previous, q).allocations.map((x) => [x.batchId, x.quantity]);
  assert.deepEqual(pick(4000), [
    ['a', 2250],
    ['b', 1750],
  ]);
  assert.deepEqual(pick(2500), [
    ['a', 2250],
    ['b', 250],
  ]);
  assert.deepEqual(pick(5125), [
    ['pronto', 1125],
    ['a', 2250],
    ['b', 1750],
  ]);
  // El exceso puede volver a un lote de la original si es el único que queda.
  assert.deepEqual(allocateCorrectedOutput([batch('a', null, 3000)], [{ batchId: 'a', quantity: 1000 }], 2500).allocations, [
    { batchId: 'a', quantity: 2500, expiresOn: null },
  ]);
  assert.deepEqual(allocateCorrectedOutput(batches, previous, 10251), { ok: false, available: 10250 });
  assert.equal(batches[1].stock, 2250, 'no cambia los lotes recibidos');
});

test('allocateOutput toma exactamente toda la existencia', () => {
  const result = allocateOutput([batch('a', '2026-01-01', 125), batch('b', null, 875)], 1000);
  assert.equal(
    result.allocations.reduce((s, a) => s + a.quantity, 0),
    1000,
  );
});

const cashier = { id: 'u1', role: 'cashier', branchId: 'b1', active: true };
const admin = { id: 'u2', role: 'admin', branchId: null, active: true };
const superadmin = { id: 'u3', role: 'superadmin', branchId: null, active: true };

test('el cajero registra, edita y anula en su sucursal, pero no administra', () => {
  for (const permission of [
    'inventory.view',
    'inventory.entry',
    'inventory.output',
    'inventory.void',
    'products.create',
    'products.edit',
  ]) {
    assert.equal(can(cashier, permission), true, permission);
  }
  assert.equal(can(cashier, 'export.csv'), true);
  for (const permission of [
    'users.manage',
    'settings.manage',
    'audit.view',
    'branches.all',
    'catalog.manage',
    'reports.view',
    'designs.view',
  ]) {
    assert.equal(can(cashier, permission), false, permission);
  }
});

test('el administrador registra en todas las sucursales, agrega categorías y unidades y ve reportes y diseños, pero no administra ni ve la auditoría', () => {
  const allowed = [
    'inventory.view',
    'inventory.entry',
    'inventory.output',
    'inventory.void',
    'products.create',
    'products.edit',
    'export.csv',
    'branches.all',
    'catalog.manage',
    'reports.view',
    'designs.view',
  ];
  for (const permission of PERMISSIONS) assert.equal(can(admin, permission), allowed.includes(permission), permission);
});

test('el superadmin tiene todos los permisos; un usuario inactivo o desconocido, ninguno', () => {
  for (const permission of PERMISSIONS) assert.equal(can(superadmin, permission), true, permission);
  assert.equal(can(superadmin, 'permiso.inexistente'), false);
  assert.equal(can({ ...superadmin, active: false }, 'inventory.view'), false);
  assert.equal(can({ ...cashier, role: 'gerente' }, 'inventory.view'), false);
  assert.equal(can(null, 'inventory.view'), false);
  assert.equal(can(undefined, 'inventory.view'), false);
});

test('el cajero siempre trabaja en su sucursal; el administrador y el superadmin, en la que pidan', () => {
  assert.equal(resolveBranch(cashier, 'otra'), 'b1');
  assert.equal(resolveBranch(cashier, undefined), 'b1');
  assert.equal(resolveBranch(admin, 'b9'), 'b9');
  assert.equal(resolveBranch(admin, ''), null);
  assert.equal(resolveBranch(superadmin, 'b8'), 'b8');
});

test('validaciones básicas de formato', () => {
  assert.equal(isUuid('3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e'), true);
  assert.equal(isUuid('no-es-uuid'), false);
  assert.equal(isUuid(42), false);
  assert.equal(isIsoDate('2026-02-28'), true);
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isIsoDate('2028-02-29'), true);
  assert.equal(isIsoDate('28/02/2026'), false);
  assert.equal(isIsoDate(null), false);
  assert.equal(cleanText('  hola  ', 10), 'hola');
  assert.equal(cleanText('abcdef', 3), 'abc');
  assert.equal(cleanText(5, 3), '');
  assert.equal(cleanText('Caja\u0000 da\u0007ñada\u007f\t', 20), 'Caja dañada');
  assert.equal(cleanText('línea 1\nlínea 2', 20), 'línea 1\nlínea 2');
});

const CATEGORY = '3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e';
const UNIT_NAMES = ['unidad', 'dosis', 'galón'];

test('validateProduct limpia y convierte a centavos', () => {
  const p = validateProduct(
    {
      name: '  Vacuna triple ',
      code: '',
      categoryId: CATEGORY,
      unit: 'dosis',
      salePrice: '350',
      cost: '210.5',
      tracksExpiry: true,
    },
    UNIT_NAMES,
  );
  assert.deepEqual(p, {
    name: 'Vacuna triple',
    code: null,
    categoryId: CATEGORY,
    unit: 'dosis',
    allowsFraction: false,
    tracksExpiry: true,
    salePriceCents: 35000,
    costCents: 21050,
  });
});

test('validateProduct devuelve un mensaje por campo', () => {
  assert.throws(
    () => validateProduct({ name: '', code: 'x'.repeat(41), categoryId: 'mal', unit: 'barril', salePrice: 'abc', cost: '-1' }, UNIT_NAMES),
    (error) => {
      assert.ok(error instanceof ValidationError);
      assert.deepEqual(Object.keys(error.fields).sort(), ['categoryId', 'code', 'cost', 'name', 'salePrice', 'unit']);
      return true;
    },
  );
  assert.throws(
    () => validateProduct({ name: 'x'.repeat(121), categoryId: CATEGORY, unit: 'unidad' }, UNIT_NAMES),
    (e) => Boolean(e.fields.name),
  );
});

test('validateProduct acepta solo las unidades recibidas', () => {
  const input = { name: 'Desinfectante', categoryId: CATEGORY, unit: 'galón' };
  assert.equal(validateProduct(input, UNIT_NAMES).unit, 'galón');
  assert.throws(
    () => validateProduct(input, ['unidad']),
    (e) => e.fields.unit === 'Seleccionar la unidad de medida.',
  );
});

test('validatePassword y validateUser', () => {
  assert.match(validatePassword('corta'), /8 caracteres/);
  assert.match(validatePassword('x'.repeat(129)), /128/);
  assert.equal(validatePassword('suficiente'), null);
  const user = validateUser(
    { username: ' Maria.Lopez ', fullName: 'María López', role: 'cashier', branchId: CATEGORY, password: '12345678' },
    { requirePassword: true },
  );
  assert.equal(user.username, 'maria.lopez');
  const owner = validateUser({ username: 'jefe', fullName: 'Jefe', role: 'admin', branchId: CATEGORY }, { requirePassword: false });
  assert.equal(owner.branchId, null);
  const dev = validateUser({ username: 'dev', fullName: 'Dev', role: 'superadmin', branchId: CATEGORY }, { requirePassword: false });
  assert.deepEqual([dev.role, dev.branchId], ['superadmin', null]);
  assert.throws(
    () => validateUser({ username: 'ñ', fullName: '', role: 'otro', password: '1' }, { requirePassword: true }),
    (e) => ['username', 'fullName', 'role', 'password'].every((k) => e.fields[k]),
  );
  assert.throws(
    () => validateUser({ username: 'caja1', fullName: 'Caja', role: 'cashier' }, { requirePassword: false }),
    (e) => Boolean(e.fields.branchId),
  );
});

test('la hora real de una operación sin conexión: hasta 5 minutos adelantada y hasta 7 días atrás', () => {
  const now = new Date('2026-11-10T18:00:00.000Z');
  assert.deepEqual(validateOccurredAt(undefined, now), { ok: true, value: null });
  assert.deepEqual(validateOccurredAt('', now), { ok: true, value: null });
  assert.deepEqual(validateOccurredAt('2026-11-10T11:30:00-06:00', now), { ok: true, value: '2026-11-10T17:30:00.000Z' });
  assert.equal(validateOccurredAt('2026-11-10T18:05:00.000Z', now).ok, true);
  assert.equal(validateOccurredAt('2026-11-03T18:00:00.000Z', now).ok, true);
  assert.match(validateOccurredAt('2026-11-10T18:05:01.000Z', now).error, /adelantada/);
  assert.match(validateOccurredAt('2026-11-03T17:59:59.000Z', now).error, /más de 7 días/);
  for (const bad of [
    '2026-11-10',
    'ayer',
    '2026-13-40T10:00:00Z',
    12345,
    '2026-11-10 10:00:00',
    '2026-11-31T10:00:00Z',
    '2026-11-10T24:00:00Z',
    '2026-11-10T10:60:00Z',
  ]) {
    assert.match(validateOccurredAt(bad, now).error, /no es válida/);
  }
});
