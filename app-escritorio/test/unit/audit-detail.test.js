import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditDetail } from '../../src/renderer/js/shared/audit-detail.js';

const row = (extra) => ({
  action: 'login',
  userId: 1,
  userName: 'Ana',
  targetId: null,
  targetName: null,
  typedUsername: null,
  before: null,
  after: null,
  ...extra,
});

test('el detalle dice a quién afectó y qué cambió, sin nombres técnicos', () => {
  assert.equal(auditDetail(row({})), '');
  assert.equal(auditDetail(row({ userName: null, typedUsername: 'nadie' })), 'Usuario escrito: nadie');
  assert.equal(auditDetail(row({ targetId: 1, targetName: 'Ana' })), '', 'la propia persona no se repite');
  assert.equal(
    auditDetail(
      row({
        action: 'user_created',
        targetId: 2,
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
        targetId: 2,
        targetName: 'Luis Pérez',
        before: { username: 'luis', fullName: 'Luis', role: 'cajero', active: true },
        after: { username: 'luis', fullName: 'Luis Pérez', role: 'administrador', active: true },
      }),
    ),
    'Afectado: Luis Pérez. Nombre: de Luis a Luis Pérez. Puesto: de Cajero a Administrador',
  );
  assert.equal(
    auditDetail(row({ action: 'user_deactivated', targetId: 2, targetName: 'Luis', before: { active: true }, after: { active: false } })),
    'Afectado: Luis. Activo: de sí a no',
  );
  assert.equal(auditDetail(row({ action: 'user_updated', before: { fullName: '' }, after: { fullName: 'X' } })), 'Nombre: de vacío a X');
  assert.equal(
    auditDetail(
      row({
        action: 'password_reset',
        targetId: 2,
        targetName: 'Luis',
        before: { locked: true, mustChangePassword: false },
        after: { locked: false, mustChangePassword: true },
      }),
    ),
    'Afectado: Luis. Bloqueado: de sí a no. Falta elegir su clave: de no a sí',
  );
  assert.equal(
    auditDetail(
      row({
        action: 'settings_updated',
        before: { expiryUrgentDays: 30, minQuantityMilli: null, fixedFundCents: 150050, ticketWidthMm: 80 },
        after: { expiryUrgentDays: 15, minQuantityMilli: 2500, fixedFundCents: 0, ticketWidthMm: 58 },
      }),
    ),
    'Alerta roja: de 30 días antes a 15 días antes. Cantidad mínima: de Sin definir a 2.5. Fondo fijo: de L 1,500.50 a L 0.00. Ancho del ticket: de 80 mm a 58 mm',
  );
  assert.equal(
    auditDetail(
      row({
        action: 'settings_updated',
        before: { expiryWarningDays: 2, expiryUrgentDays: 1, fixedFundCents: 0 },
        after: { expiryWarningDays: 1, expiryUrgentDays: 2, fixedFundCents: null },
      }),
    ),
    'Alerta amarilla: de 2 días antes a 1 día antes. Alerta roja: de 1 día antes a 2 días antes. Fondo fijo: de L 0.00 a Sin definir',
  );
});

test('otra persona con el mismo nombre sí aparece como afectada', () => {
  assert.equal(
    auditDetail(row({ action: 'user_deactivated', targetId: 2, targetName: 'Ana', before: { active: true }, after: { active: false } })),
    'Afectado: Ana. Activo: de sí a no',
  );
});

test('un nombre que termina en punto no deja dos puntos seguidos', () => {
  const detail = auditDetail(
    row({
      action: 'user_updated',
      targetId: 2,
      targetName: 'Luis Jr.',
      before: { fullName: 'Luis', role: 'cajero' },
      after: { fullName: 'Luis Jr.', role: 'administrador' },
    }),
  );
  assert.equal(detail, 'Afectado: Luis Jr. Nombre: de Luis a Luis Jr. Puesto: de Cajero a Administrador');
  assert.doesNotMatch(detail, /\.\./);
});

test('en categorías y unidades dice cuál fue, aunque la persona tenga el mismo número', () => {
  assert.equal(
    auditDetail(
      row({
        action: 'category_updated',
        entity: 'category',
        targetName: 'Medicinas',
        before: { name: 'Medicina' },
        after: { name: 'Medicinas' },
      }),
    ),
    'Categoría: Medicinas. Nombre: de Medicina a Medicinas',
  );
  assert.equal(
    auditDetail(row({ action: 'unit_created', entity: 'unit', userId: 1, targetName: 'libra', after: { name: 'libra', active: true } })),
    'Unidad: libra. Nombre: libra. Activo: sí',
  );
});
