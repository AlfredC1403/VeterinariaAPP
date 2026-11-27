import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can, PERMISSIONS } from '../../src/renderer/js/shared/permissions.js';

const user = (role, active = true) => ({ role, active });

// Lo que el superadmin sí puede: consultar (también los reportes), la configuración, las herramientas técnicas y la impresora.
const SUPERADMIN = [
  'business.view',
  'users.view',
  'audit.view',
  'settings.manage',
  'tools.technical',
  'tickets.print',
  'printer.manage',
  'reports.view',
];
// Lo que el superadmin no puede hacer: todo lo que cambia datos del negocio (plan, Fase 2).
const BUSINESS_CHANGES = PERMISSIONS.filter((p) => !SUPERADMIN.includes(p));

test('el cajero hace todo lo del negocio, también reabrir cierres y elegir la impresora, pero no usuarios, configuración ni auditoría', () => {
  for (const p of BUSINESS_CHANGES.filter((p) => p !== 'users.manage')) assert.ok(can(user('cajero'), p), p);
  for (const p of ['tickets.print', 'printer.manage', 'reports.view']) assert.ok(can(user('cajero'), p), p);
  for (const p of ['users.view', 'users.manage', 'settings.manage', 'audit.view', 'tools.technical']) {
    assert.equal(can(user('cajero'), p), false, p);
  }
});

test('el administrador hace todo lo del cajero, más usuarios, configuración y auditoría', () => {
  for (const p of PERMISSIONS.filter((p) => p !== 'tools.technical')) assert.ok(can(user('administrador'), p), p);
  assert.equal(can(user('administrador'), 'tools.technical'), false);
});

test('el superadmin consulta y usa herramientas técnicas, pero no cambia ningún dato del negocio', () => {
  assert.equal(BUSINESS_CHANGES.length, 14);
  for (const p of BUSINESS_CHANGES) assert.equal(can(user('superadmin'), p), false, p);
  for (const p of SUPERADMIN) assert.ok(can(user('superadmin'), p), p);
});

test('sin usuario, inactivo, Soporte técnico o con un permiso inventado no hay acceso', () => {
  for (const p of PERMISSIONS) {
    assert.equal(can(null, p), false);
    assert.equal(can(user('administrador', false), p), false);
    assert.equal(can(user('soporte'), p), false);
  }
  assert.equal(can(user('administrador'), 'inventado'), false);
  assert.equal(can(user('administrador'), '__proto__'), false);
});
