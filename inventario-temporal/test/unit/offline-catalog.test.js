import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { filterCatalog, pageOf } from '../../public/js/shared/offline-catalog.js';
import { normalizeText } from '../../public/js/shared/text.js';

describe('catálogo guardado', () => {
  const items = [
    { id: '1', name: 'Vacuna Rabia', code: 'VR-1', categoryId: 'c1', stock: 0, lowStock: true, expiryStatus: 'none' },
    { id: '2', name: 'Alimento Cachorro', code: null, categoryId: 'c2', stock: 5000, lowStock: true, expiryStatus: 'red' },
    { id: '3', name: 'Antipulgas', code: 'AP', categoryId: 'c1', stock: 20000, lowStock: false, expiryStatus: 'expired' },
    { id: '4', name: 'Collar', code: 'COL', categoryId: 'c2', stock: 3000, lowStock: false, expiryStatus: 'yellow' },
  ];

  test('busca por nombre sin tildes ni mayúsculas, y por código', () => {
    assert.deepEqual(
      filterCatalog(items, { q: 'VACÚNA' }).map((p) => p.id),
      ['1'],
    );
    assert.deepEqual(
      filterCatalog(items, { q: 'ap' }).map((p) => p.id),
      ['3'],
    );
    assert.equal(filterCatalog(items).length, 4);
  });

  test('filtra por categoría y por estado', () => {
    assert.deepEqual(
      filterCatalog(items, { categoryId: 'c2' }).map((p) => p.id),
      ['2', '4'],
    );
    assert.deepEqual(
      filterCatalog(items, { status: 'out' }).map((p) => p.id),
      ['1'],
    );
    assert.deepEqual(
      filterCatalog(items, { status: 'low' }).map((p) => p.id),
      ['1', '2'],
    );
    assert.deepEqual(
      ['expired', 'red', 'yellow'].map((status) => filterCatalog(items, { status }).map((p) => p.id)),
      [['3'], ['2'], ['4']],
    );
    assert.equal(filterCatalog(items, { status: 'raro' }).length, 4);
  });

  test('pagina y ajusta la página si se pasa del total', () => {
    const list = Array.from({ length: 27 }, (_, i) => i);
    assert.deepEqual(pageOf(list, { page: 2, pageSize: 25 }), { items: [25, 26], total: 27, page: 2, pageSize: 25, pages: 2 });
    assert.equal(pageOf(list, { page: 9, pageSize: 10 }).page, 3);
    assert.deepEqual(pageOf([], { page: 1, pageSize: 10 }), { items: [], total: 0, page: 1, pageSize: 10, pages: 1 });
  });
});

test('normalizeText ignora mayúsculas y tildes, y tolera valores vacíos', () => {
  assert.equal(normalizeText('Pañal ÁÉÍÓÚ'), 'panal aeiou');
  assert.equal(normalizeText(null), '');
});
