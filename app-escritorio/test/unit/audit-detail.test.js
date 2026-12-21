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
  assert.equal(auditDetail(row({ action: 'session_expired', after: { clockBack: true } })), 'Se atrasó la hora de la computadora: sí');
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

test('en productos dice cuál fue y qué datos cambiaron, en el formato de la pantalla', () => {
  const product = (extra) => row({ entity: 'product', targetName: 'Concentrado para cerdo', ...extra });
  assert.equal(
    auditDetail(
      product({
        action: 'product_created',
        after: {
          code: 'ALI-001',
          name: 'Concentrado para cerdo',
          categoryName: 'Alimento',
          unitName: 'libra',
          allowsFraction: true,
          tracksExpiry: false,
          costCents: 850,
          priceCents: 1100,
        },
      }),
    ),
    'Producto: Concentrado para cerdo. Nombre: Concentrado para cerdo. Código: ALI-001. Categoría: Alimento. Unidad: libra. ' +
      'Se vende con fracción: sí. Lleva vencimiento: no. Costo: L 8.50. Precio: L 11.00',
  );
  assert.equal(
    auditDetail(
      product({
        action: 'product_updated',
        before: { allowsFraction: false, tracksExpiry: true, costCents: 850 },
        after: { allowsFraction: true, tracksExpiry: false, costCents: 875 },
      }),
    ),
    'Producto: Concentrado para cerdo. Se vende con fracción: de no a sí. Lleva vencimiento: de sí a no. Costo: de L 8.50 a L 8.75',
  );
  // Solo cambió el precio: el nombre de la unidad de venta va igual, para saber cuál fue, y la unidad del producto no se lista.
  assert.equal(
    auditDetail(
      product({
        action: 'sale_unit_updated',
        before: { saleUnitName: 'Saco', priceCents: 95000, productUnitName: 'libra' },
        after: { saleUnitName: 'Saco', priceCents: 98000, productUnitName: 'libra' },
      }),
    ),
    'Producto: Concentrado para cerdo. Unidad de venta: Saco. Precio: de L 950.00 a L 980.00',
  );
  assert.equal(
    auditDetail(
      product({
        action: 'sale_unit_updated',
        before: { saleUnitName: 'Saco', factorMilli: 100000, productUnitName: 'libra' },
        after: { saleUnitName: 'Saco grande', factorMilli: 100500, productUnitName: 'libra' },
      }),
    ),
    'Producto: Concentrado para cerdo. Unidad de venta: de Saco a Saco grande. Equivale a: de 100 libras a 100.5 libras',
  );
  assert.equal(
    auditDetail(
      product({
        action: 'sale_unit_deactivated',
        before: { saleUnitName: 'Saco', active: true },
        after: { saleUnitName: 'Saco', active: false },
      }),
    ),
    'Producto: Concentrado para cerdo. Unidad de venta: Saco. Activo: de sí a no',
  );
  // Un registro sin la unidad del producto muestra la equivalencia sola.
  assert.equal(
    auditDetail(product({ action: 'sale_unit_created', after: { saleUnitName: 'Saco', factorMilli: 1500000 } })),
    'Producto: Concentrado para cerdo. Unidad de venta: Saco. Equivale a: 1,500',
  );
});

test('en un servicio, el precio se nombra Precio sugerido, como en su pantalla', () => {
  const service = (extra) => row({ entity: 'service', targetName: 'Consulta general', ...extra });
  assert.equal(
    auditDetail(service({ action: 'service_updated', before: { priceCents: 25000 }, after: { priceCents: 27550 } })),
    'Servicio: Consulta general. Precio sugerido: de L 250.00 a L 275.50',
  );
  assert.equal(
    auditDetail(service({ action: 'service_created', after: { code: 'SRV-1', name: 'Consulta general', priceCents: 25000 } })),
    'Servicio: Consulta general. Nombre: Consulta general. Código: SRV-1. Precio sugerido: L 250.00',
  );
});

test('abonos y ventas a crédito: código del abono, saldo a favor y límite pasado', () => {
  assert.equal(
    auditDetail(
      row({
        action: 'credit_payment_voided',
        entity: 'customer',
        before: { balanceCents: -5000 },
        after: { paymentCode: 'P-A-000012', paymentCents: 20000, voidReason: 'Cliente equivocado', balanceCents: 15000 },
      }),
    ),
    'Abono: P-A-000012. Motivo de la anulación: Cliente equivocado. Monto del abono: L 200.00. Saldo: de L 50.00 a favor a L 150.00',
  );
  assert.equal(
    auditDetail(
      row({
        action: 'credit_sale',
        entity: 'customer',
        targetId: 3,
        targetName: 'Juan Pérez',
        before: { balanceCents: 0 },
        after: { saleCode: 'P-000001', creditCents: 1, overLimit: false, balanceCents: 1 },
      }),
    ),
    'Cliente: Juan Pérez. Venta: P-000001. A crédito: L 0.01. Pasó el límite: no. Saldo: de L 0.00 a L 0.01',
  );
  assert.match(auditDetail(row({ action: 'credit_sale', after: { overLimit: true } })), /Pasó el límite: sí/);
});
