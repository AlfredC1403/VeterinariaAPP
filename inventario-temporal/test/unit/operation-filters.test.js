import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operationFilters } from '../../src/services/inventory.js';

const BRANCH = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const base = { branchId: BRANCH, timeZone: 'America/Tegucigalpa' };
const params = (filters) => operationFilters({ ...base, ...filters }).params;

test('sin filtros solo queda la sucursal y la zona horaria', () => {
  assert.deepEqual(params({}), [BRANCH, null, null, null, null, 'America/Tegucigalpa', '', null, null]);
});

test('los valores válidos pasan tal cual', () => {
  const p = params({ productId: USER, kind: 'output', from: '2026-01-01', to: '2026-01-31', reason: 'Merma o daño', userId: USER });
  assert.deepEqual(p, [BRANCH, USER, 'output', '2026-01-01', '2026-01-31', 'America/Tegucigalpa', '', 'Merma o daño', USER]);
});

test('uuid, tipo, motivo y fechas inválidos se ignoran', () => {
  const p = params({ productId: 'x', kind: 'borrar', from: '2026-13-01', to: 'ayer', reason: 'Inventado', userId: 'no-es-uuid' });
  assert.deepEqual(p, [BRANCH, null, null, null, null, 'America/Tegucigalpa', '', null, null]);
});

test('los motivos de entrada y de salida sirven', () => {
  assert.equal(params({ reason: 'Compra' })[7], 'Compra');
  assert.equal(params({ reason: 'Venta' })[7], 'Venta');
});

test('la búsqueda escapa % _ y \\ y quita los espacios de los lados', () => {
  assert.equal(params({ q: '  100%_a\\b  ' })[6], '100\\%\\_a\\\\b');
  assert.equal(params({ q: null })[6], '');
});

test('la búsqueda se recorta a 100 caracteres', () => {
  assert.equal(params({ q: 'a'.repeat(150) })[6], 'a'.repeat(100));
});

test('el WHERE usa los marcadores $1 a $9', () => {
  const { where } = operationFilters(base);
  for (let i = 1; i <= 9; i++) assert.match(where, new RegExp(`\\$${i}\\b`));
  assert.doesNotMatch(where, /\$10\b/);
});
