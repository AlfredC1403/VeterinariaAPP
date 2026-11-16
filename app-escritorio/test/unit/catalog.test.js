import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogKey, catalogNameProblem, cleanCatalogName, duplicateMessage } from '../../src/renderer/js/shared/catalog.js';

test('el nombre se limpia de espacios y la unidad queda en minúscula', () => {
  assert.equal(cleanCatalogName('category', '  Alimento   para  perro '), 'Alimento para perro');
  assert.equal(cleanCatalogName('unit', ' Frasco de 100 ML '), 'frasco de 100 ml');
  assert.equal(cleanCatalogName('unit', 'GALÓN'), 'galón');
  assert.equal(cleanCatalogName('unit', null), '');
});

test('el aviso dice qué falta o cuánto cabe', () => {
  assert.equal(catalogNameProblem('category', '   '), 'Ingresar el nombre de la categoría.');
  assert.equal(catalogNameProblem('unit', undefined), 'Ingresar el nombre de la unidad.');
  assert.equal(catalogNameProblem('unit', 'x'.repeat(60)), '');
  assert.equal(catalogNameProblem('unit', 'x'.repeat(61)), 'El nombre admite hasta 60 caracteres.');
  // Los espacios de más no cuentan para el largo.
  assert.equal(catalogNameProblem('category', ` ${'x'.repeat(30)}    ${'y'.repeat(29)} `), '');
});

test('se comparan sin mayúsculas ni tildes, pero la ñ es otra letra', () => {
  assert.equal(catalogKey('Galón'), catalogKey('GALON'));
  assert.notEqual(catalogKey('libra'), catalogKey('libras'));
  assert.notEqual(catalogKey('Año'), catalogKey('ano'));
  assert.equal(catalogKey('AÑO'), 'año');
  // La ñ escrita como n más tilde combinada es la misma ñ.
  assert.equal(catalogKey('an\u0303o'), 'año');
  assert.equal(catalogKey('Ñandú'), 'ñandu');
});

test('el aviso de repetido dice qué hacer en cada caso', () => {
  assert.match(duplicateMessage('category'), /Elegirla en la lista al crear el producto/);
  assert.equal(
    duplicateMessage('unit', { inactive: true }),
    'Ya existe una unidad desactivada con ese nombre. Activarla en la lista de unidades.',
  );
  assert.equal(duplicateMessage('category', { renaming: true }), 'Ya existe otra categoría con ese nombre. Escribir un nombre distinto.');
});
