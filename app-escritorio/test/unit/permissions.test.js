import { test } from 'node:test';
import assert from 'node:assert/strict';
import { can, PERMISSIONS } from '../../src/renderer/js/shared/permissions.js';

const user = (role, active = true) => ({ role, active });

// Lo que el superadmin no puede hacer: todo lo que cambia datos del negocio (plan, Fase 2).
const BUSINESS_CHANGES = PERMISSIONS.filter(
  (p) => !['business.view', 'users.view', 'audit.view', 'settings.manage', 'tools.technical'].includes(p),
);

test('el cajero hace todo lo del negocio, pero no usuarios, configuración, auditoría ni reabrir cierres', () => {
  for (const p of BUSINESS_CHANGES.filter((p) => !['cash.reopen', 'users.manage'].includes(p))) assert.ok(can(user('cajero'), p), p);
  for (const p of ['users.view', 'users.manage', 'settings.manage', 'audit.view', 'cash.reopen', 'tools.technical']) {
    assert.equal(can(user('cajero'), p), false, p);
  }
});

test('el administrador hace todo lo del cajero, más usuarios, configuración, auditoría y reabrir cierres', () => {
  for (const p of PERMISSIONS.filter((p) => p !== 'tools.technical')) assert.ok(can(user('administrador'), p), p);
  assert.equal(can(user('administrador'), 'tools.technical'), false);
});

test('el superadmin consulta y usa herramientas técnicas, pero no cambia ningún dato del negocio', () => {
  assert.equal(BUSINESS_CHANGES.length, 14);
  for (const p of BUSINESS_CHANGES) assert.equal(can(user('superadmin'), p), false, p);
  for (const p of ['business.view', 'users.view', 'audit.view', 'settings.manage', 'tools.technical'])
    assert.ok(can(user('superadmin'), p), p);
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
