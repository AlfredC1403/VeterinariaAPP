import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';

const row = (extra) => ({ action: 'login', userName: 'Ana', targetName: null, typedUsername: null, before: null, after: null, ...extra });

test('el detalle dice a quién afectó y qué cambió, sin nombres técnicos', () => {
  assert.equal(auditDetail(row({})), '');
  assert.equal(auditDetail(row({ userName: null, typedUsername: 'nadie' })), 'Usuario escrito: nadie');
  assert.equal(auditDetail(row({ targetName: 'Ana' })), '', 'la propia persona no se repite');
  assert.equal(
    auditDetail(
      row({
        action: 'user_created',
        targetName: 'Luis',
        after: { username: 'luis', fullName: 'Luis', role: 'cajero', active: true },
      }),
    ),
    'Afectado: Luis. Nombre: Luis. Usuario: luis. Puesto: Cajero. Activo: sí',
  );
  assert.equal(
    auditDetail(
      row({
        action: 'user_updated',
        targetName: 'Luis Pérez',
        before: { username: 'luis', fullName: 'Luis', role: 'cajero', active: true },
        after: { username: 'luis', fullName: 'Luis Pérez', role: 'administrador', active: true },
      }),
    ),
    'Afectado: Luis Pérez. Nombre: de Luis a Luis Pérez. Puesto: de Cajero a Administrador',
  );
  assert.equal(
    auditDetail(row({ action: 'user_deactivated', targetName: 'Luis', before: { active: true }, after: { active: false } })),
    'Afectado: Luis. Activo: de sí a no',
  );
  assert.equal(auditDetail(row({ action: 'user_updated', before: { fullName: '' }, after: { fullName: 'X' } })), 'Nombre: de vacío a X');
  assert.equal(
    auditDetail(
      row({
        action: 'password_reset',
        targetName: 'Luis',
        before: { locked: true, mustChangePassword: false },
        after: { locked: false, mustChangePassword: true },
      }),
    ),
    'Afectado: Luis. Bloqueado: de sí a no. Falta elegir su clave: de no a sí',
  );
});
