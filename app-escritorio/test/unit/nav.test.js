import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupNav } from '../../src/renderer/js/shared/nav.js';

test('el menú junta las entradas por grupo en el orden en que aparece cada grupo', () => {
  const items = [
    { key: 'inicio', group: 'General' },
    { key: 'usuarios', group: 'Administración' },
    { key: 'vender', group: 'General' },
    { key: 'auditoria', group: 'Administración' },
  ];
  assert.deepEqual(
    groupNav(items).map((g) => [g.name, g.items.map((i) => i.key)]),
    [
      ['General', ['inicio', 'vender']],
      ['Administración', ['usuarios', 'auditoria']],
    ],
  );
});

test('sin entradas no hay grupos, y un grupo con una sola entrada queda solo', () => {
  assert.deepEqual(groupNav([]), []);
  assert.deepEqual(groupNav([{ key: 'inicio', group: 'General' }]), [{ name: 'General', items: [{ key: 'inicio', group: 'General' }] }]);
});
