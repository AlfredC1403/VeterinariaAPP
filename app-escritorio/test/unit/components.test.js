import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, createListMemory, pageInfo, validPageSize } from '../../src/renderer/js/shared/pagination.js';
import { filterOptions, isPrintableKey, rovingIndex, typeaheadIndex } from '../../src/renderer/js/shared/keyboard.js';

test('las listas se paginan de a 10, 25 o 50, con 25 por defecto', () => {
  assert.deepEqual(PAGE_SIZES, [10, 25, 50]);
  assert.equal(DEFAULT_PAGE_SIZE, 25);
  assert.equal(validPageSize(10), 10);
  assert.equal(validPageSize(100), 25);
  assert.equal(validPageSize('10'), 25);
  assert.equal(validPageSize(undefined), 25);
});

test('pageInfo calcula páginas, desde y hasta', () => {
  assert.deepEqual(pageInfo({ total: 60, page: 2, pageSize: 25 }), {
    page: 2,
    pageSize: 25,
    pages: 3,
    total: 60,
    offset: 25,
    from: 26,
    to: 50,
  });
  const last = pageInfo({ total: 60, page: 3, pageSize: 25 });
  assert.equal(last.from, 51);
  assert.equal(last.to, 60);
  assert.equal(pageInfo({ total: 50, pageSize: 50 }).pages, 1);
  assert.equal(pageInfo({ total: 51, pageSize: 50 }).pages, 2);
});

test('pageInfo sin registros muestra una sola página vacía', () => {
  const info = pageInfo({ total: 0, page: 4 });
  assert.equal(info.page, 1);
  assert.equal(info.pages, 1);
  assert.equal(info.from, 0);
  assert.equal(info.to, 0);
});

test('pageInfo lleva a una página que existe: cero, negativos, decimales y páginas de más', () => {
  assert.equal(pageInfo({ total: 30, page: 0, pageSize: 10 }).page, 1);
  assert.equal(pageInfo({ total: 30, page: -2, pageSize: 10 }).page, 1);
  assert.equal(pageInfo({ total: 30, page: 2.7, pageSize: 10 }).page, 2);
  assert.equal(pageInfo({ total: 30, page: 9, pageSize: 10 }).page, 3);
  assert.equal(pageInfo({ total: 30, page: 'x', pageSize: 10 }).page, 1);
  assert.equal(pageInfo({ total: 30.9, pageSize: 10 }).total, 30);
  assert.equal(pageInfo({ total: -5 }).total, 0);
  assert.equal(pageInfo({ total: 30, pageSize: 7 }).pageSize, 25);
});

test('la memoria de listas conserva página, tamaño, búsqueda y filtros al volver del detalle', () => {
  const memory = createListMemory();
  assert.deepEqual(memory.restore('productos'), { page: 1, pageSize: 25, search: '', filters: {} });
  memory.save('productos', { page: 3, pageSize: 10, search: 'vacuna', filters: { category: 'perros' } });
  const restored = memory.restore('productos');
  assert.deepEqual(restored, { page: 3, pageSize: 10, search: 'vacuna', filters: { category: 'perros' } });
  // Cambiar lo devuelto no cambia lo guardado.
  restored.filters.category = 'gatos';
  assert.equal(memory.restore('productos').filters.category, 'perros');
  assert.deepEqual(memory.restore('ventas'), { page: 1, pageSize: 25, search: '', filters: {} });
  memory.save('ventas', { page: -1, pageSize: 30, search: null });
  assert.deepEqual(memory.restore('ventas'), { page: 1, pageSize: 25, search: '', filters: {} });
  memory.save('ventas');
  assert.equal(memory.restore('ventas').page, 1);
  memory.clear();
  assert.deepEqual(memory.restore('productos'), { page: 1, pageSize: 25, search: '', filters: {} });
});

test('rovingIndex: flechas dan la vuelta, Home y End van a los extremos', () => {
  assert.equal(rovingIndex(0, 3, 'ArrowDown'), 1);
  assert.equal(rovingIndex(2, 3, 'ArrowDown'), 0);
  assert.equal(rovingIndex(2, 3, 'ArrowRight'), 0);
  assert.equal(rovingIndex(0, 3, 'ArrowUp'), 2);
  assert.equal(rovingIndex(0, 3, 'ArrowLeft'), 2);
  assert.equal(rovingIndex(1, 3, 'Home'), 0);
  assert.equal(rovingIndex(1, 3, 'End'), 2);
  assert.equal(rovingIndex(1, 3, 'Enter'), null);
  assert.equal(rovingIndex(0, 0, 'ArrowDown'), null);
});

test('rovingIndex en un menú: solo flechas arriba y abajo, y sin foco empieza por un extremo', () => {
  assert.equal(rovingIndex(0, 3, 'ArrowRight', { vertical: true }), null);
  assert.equal(rovingIndex(0, 3, 'ArrowLeft', { vertical: true }), null);
  assert.equal(rovingIndex(-1, 3, 'ArrowDown', { vertical: true }), 0);
  assert.equal(rovingIndex(-1, 3, 'ArrowUp', { vertical: true }), 2);
});

test('typeaheadIndex salta a la siguiente opción que empieza con la letra, sin tildes ni mayúsculas', () => {
  const labels = ['Vacuna', 'Antiparasitario', 'Vitamina', 'Ácido'];
  assert.equal(typeaheadIndex(labels, -1, 'v'), 0);
  assert.equal(typeaheadIndex(labels, 0, 'v'), 2);
  assert.equal(typeaheadIndex(labels, 2, 'V'), 0);
  assert.equal(typeaheadIndex(labels, 0, 'a'), 1);
  assert.equal(typeaheadIndex(labels, 1, 'a'), 3);
  assert.equal(typeaheadIndex(labels, 0, 'z'), -1);
  assert.equal(typeaheadIndex(labels, 0, ' '), -1);
  assert.equal(typeaheadIndex([], -1, 'a'), -1);
});

test('filterOptions deja las opciones que contienen lo escrito', () => {
  const options = [
    { value: 1, label: 'Vacuna antirrábica' },
    { value: 2, label: 'Desparasitante' },
    { value: 3, label: 'VACUNA triple' },
  ];
  assert.deepEqual(
    filterOptions(options, 'vacuna').map((o) => o.value),
    [1, 3],
  );
  assert.deepEqual(
    filterOptions(options, ' RABICA ').map((o) => o.value),
    [1],
  );
  assert.equal(filterOptions(options, ''), options);
  assert.equal(filterOptions(options, '   '), options);
  assert.deepEqual(filterOptions(options, 'collar'), []);
});

test('isPrintableKey distingue una letra de un atajo', () => {
  assert.equal(isPrintableKey({ key: 'a' }), true);
  assert.equal(isPrintableKey({ key: 'ñ' }), true);
  assert.equal(isPrintableKey({ key: 'a', ctrlKey: true }), false);
  assert.equal(isPrintableKey({ key: 'a', altKey: true }), false);
  assert.equal(isPrintableKey({ key: 'a', metaKey: true }), false);
  assert.equal(isPrintableKey({ key: 'Enter' }), false);
});

test('Mostrar ofrece Activos, Desactivados y Todos, los mismos estados que acepta la capa de datos', async () => {
  const { STATUS_OPTIONS } = await import('../../src/renderer/js/ui/list-filters.js');
  assert.deepEqual(
    STATUS_OPTIONS.map((o) => [o.value, o.label]),
    [
      ['active', 'Activos'],
      ['inactive', 'Desactivados'],
      ['all', 'Todos'],
    ],
  );
});
