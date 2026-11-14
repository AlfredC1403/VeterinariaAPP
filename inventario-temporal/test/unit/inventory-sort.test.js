import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SORT, SORT_OPTIONS, compareNames, nextSort, normalizeSort } from '../../public/js/shared/inventory-sort.js';
import { offlineSort, sortCatalog } from '../../public/js/shared/offline-catalog.js';

describe('orden del inventario', () => {
  test('normalizeSort acepta solo claves conocidas y sentido asc o desc', () => {
    assert.deepEqual(normalizeSort('stock', 'desc'), { sort: 'stock', dir: 'desc' });
    assert.deepEqual(normalizeSort('stock', 'cualquiera'), { sort: 'stock', dir: 'asc' });
    assert.deepEqual(normalizeSort('lower(p.name); DROP', 'desc'), DEFAULT_SORT);
    assert.deepEqual(normalizeSort(undefined, undefined), DEFAULT_SORT);
    for (const inherited of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      assert.deepEqual(normalizeSort(inherited, 'desc'), DEFAULT_SORT);
    }
  });

  test('un clic en la misma columna invierte el sentido y en otra empieza ascendente', () => {
    assert.deepEqual(nextSort({ sort: 'name', dir: 'asc' }, 'name'), { sort: 'name', dir: 'desc' });
    assert.deepEqual(nextSort({ sort: 'name', dir: 'desc' }, 'name'), { sort: 'name', dir: 'asc' });
    assert.deepEqual(nextSort({ sort: 'name', dir: 'desc' }, 'stock'), { sort: 'stock', dir: 'asc' });
  });

  test('el selector tiene las dos direcciones de cada columna', () => {
    assert.equal(SORT_OPTIONS.length, 12);
    assert.ok(SORT_OPTIONS.some((o) => o.value === 'expiry:asc' && o.label === 'Vence antes primero'));
  });

  test('los nombres se comparan como la collation es: sin tildes ni mayúsculas, ñ después de n', () => {
    const sorted = ['oso', 'Ñame', 'Nube', 'Árbol', 'zinc', 'ácido'].sort(compareNames);
    assert.deepEqual(sorted, ['ácido', 'Árbol', 'Nube', 'Ñame', 'oso', 'zinc']);
  });

  test('dos nombres que solo cambian en la tilde quedan en el mismo orden que en el servidor, en los dos sentidos', () => {
    const items = [{ name: 'Papá' }, { name: 'papa' }];
    assert.deepEqual(
      sortCatalog(items, { sort: 'name', dir: 'asc' }).map((p) => p.name),
      ['papa', 'Papá'],
    );
    assert.deepEqual(
      sortCatalog(items.toReversed(), { sort: 'name', dir: 'desc' }).map((p) => p.name),
      ['Papá', 'papa'],
    );
    assert.equal(compareNames('Ana', 'ana'), 0);
  });
});

describe('orden del catálogo guardado', () => {
  const items = [
    { name: 'Ñame', categoryId: 'b', stock: 2500, nextExpiry: null },
    { name: 'árnica', categoryId: 'a', stock: 0, nextExpiry: '2027-01-01' },
    { name: 'Bozal', categoryId: 'a', stock: 10000, nextExpiry: '2026-12-01' },
  ];
  const names = (list) => list.map((p) => p.name);
  const category = (id) => ({ a: 'Accesorios', b: 'Alimento' })[id];

  test('por nombre ignora tildes y mayúsculas, en los dos sentidos', () => {
    assert.deepEqual(names(sortCatalog(items, { sort: 'name', dir: 'asc' })), ['árnica', 'Bozal', 'Ñame']);
    assert.deepEqual(names(sortCatalog(items, { sort: 'name', dir: 'desc' })), ['Ñame', 'Bozal', 'árnica']);
  });

  test('por existencia con decimales y por categoría con desempate por nombre', () => {
    assert.deepEqual(names(sortCatalog(items, { sort: 'stock', dir: 'desc' })), ['Bozal', 'Ñame', 'árnica']);
    assert.deepEqual(names(sortCatalog(items, { sort: 'category', dir: 'asc' }, category)), ['árnica', 'Bozal', 'Ñame']);
  });

  test('sin vencimiento queda al final en los dos sentidos', () => {
    assert.deepEqual(names(sortCatalog(items, { sort: 'expiry', dir: 'asc' })), ['Bozal', 'árnica', 'Ñame']);
    assert.deepEqual(names(sortCatalog(items, { sort: 'expiry', dir: 'desc' })), ['árnica', 'Bozal', 'Ñame']);
  });

  test('por precio o costo sin conexión ordena por nombre de la A a la Z y no cambia la lista original', () => {
    const copy = [...items];
    assert.deepEqual(names(sortCatalog(items, { sort: 'price', dir: 'desc' })), ['árnica', 'Bozal', 'Ñame']);
    assert.deepEqual(offlineSort('cost', 'desc'), { sort: 'name', dir: 'asc' });
    assert.deepEqual(offlineSort('stock', 'desc'), { sort: 'stock', dir: 'desc' });
    assert.deepEqual(items, copy);
  });
});
