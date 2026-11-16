import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, loginReady, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const lastAudit = (db) => auditRows(db).at(-1);
const json = (text) => (text === null ? null : JSON.parse(text));

async function ready(t, username = 'cajero') {
  const ctx = await preparedDb(t);
  const { user } = await loginReady(ctx.sessions, username);
  return { ...ctx, user, call: (name, args) => ctx.api.call(name, args) };
}

const consulta = { code: 'SRV-001', name: 'Consulta general', priceCents: 25000 };

test('crear un servicio guarda código, nombre y precio sugerido, y lo audita', async (t) => {
  const c = await ready(t);
  const created = ok(c.call('services.create', { code: ' srv-001 ', name: ' Consulta   general ', priceCents: 25050 }));
  assert.deepEqual([created.code, created.name, created.priceCents, created.active], ['srv-001', 'Consulta general', 25050, true]);
  const row = c.db.prepare('SELECT * FROM items WHERE id = ?').get(created.id);
  assert.deepEqual(
    [row.kind, row.category_id, row.unit_id, row.cost_cents, row.allows_fraction, row.tracks_expiry],
    ['service', null, null, null, null, null],
  );
  const audit = lastAudit(c.db);
  assert.deepEqual(
    [audit.action, audit.entity, audit.entity_id, audit.user_id],
    ['service_created', 'service', String(created.id), c.user.id],
  );
  assert.deepEqual(json(audit.after_value), { code: 'srv-001', name: 'Consulta general', priceCents: 25050 });
  // Centavos exactos (RD-26): L 0.01 y el máximo entran tal cual.
  assert.equal(ok(c.call('services.create', { ...consulta, code: 'S1', priceCents: 1 })).priceCents, 1);
  assert.equal(ok(c.call('services.create', { ...consulta, code: 'S2', priceCents: 99999999999999 })).priceCents, 99999999999999);
});

test('el servicio se valida en la capa de datos con el aviso de cada campo (RD-32)', async (t) => {
  const c = await ready(t);
  const count = auditRows(c.db).length;
  const cases = [
    [{ ...consulta, code: '  ' }, 'code', 'Ingresar el código.'],
    [{ ...consulta, code: 'C'.repeat(21) }, 'code', 'El código admite hasta 20 caracteres.'],
    [{ ...consulta, name: '' }, 'name', 'Ingresar el nombre.'],
    [{ ...consulta, name: 'n'.repeat(81) }, 'name', 'El nombre admite hasta 80 caracteres.'],
    [{ ...consulta, priceCents: undefined }, 'priceCents', 'Ingresar el precio sugerido.'],
    [{ ...consulta, priceCents: 0 }, 'priceCents', 'El precio tiene que ser mayor que 0.'],
    [{ ...consulta, priceCents: -100 }, 'priceCents', 'El monto no puede ser negativo.'],
    [{ ...consulta, priceCents: 100000000000000 }, 'priceCents', /^El monto es demasiado grande/],
  ];
  for (const [args, field, message] of cases) {
    const response = c.call('services.create', args);
    assert.equal(response.ok, false, field);
    assert.equal(response.field, field);
    if (message instanceof RegExp) assert.match(response.message, message);
    else assert.equal(response.message, message);
  }
  assert.equal(auditRows(c.db).length, count, 'nada se audita si no se guarda');
});

test('el código no se repite entre productos y servicios, sin importar mayúsculas ni tildes', async (t) => {
  const c = await ready(t);
  const categoria = ok(c.call('categories.create', { name: 'Medicinas' }));
  const unidad = ok(c.call('units.create', { name: 'pastilla' }));
  ok(
    c.call('products.create', {
      code: 'VAC-001',
      name: 'Vacuna',
      categoryId: categoria.id,
      unitId: unidad.id,
      allowsFraction: false,
      tracksExpiry: true,
      costCents: 0,
      priceCents: 100,
    }),
  );
  const repeated = c.call('services.create', { ...consulta, code: 'vac-001' });
  assert.deepEqual(
    [repeated.ok, repeated.field, repeated.message],
    [false, 'code', 'Ya hay un producto o servicio con ese código. Escribir otro.'],
  );
  const service = ok(c.call('services.create', consulta));
  ok(c.call('services.setActive', { id: service.id, active: false }));
  assert.match(c.call('services.create', { ...consulta, code: 'Srv-001', name: 'Otro' }).message, /desactivado con ese código/);
  // Su propio código con otras mayúsculas sí se guarda.
  assert.equal(ok(c.call('services.update', { id: service.id, ...consulta, code: 'srv-001' })).code, 'srv-001');
});

test('cambiar un servicio audita solo lo que cambió, y sin cambios no guarda nada', async (t) => {
  const c = await ready(t, 'administrador');
  const service = ok(c.call('services.create', consulta));
  const count = auditRows(c.db).length;
  ok(c.call('services.update', { id: service.id, ...consulta, name: ' Consulta  general ' }));
  assert.equal(auditRows(c.db).length, count, 'sin cambios no se audita');
  assert.equal(c.db.prepare('SELECT change_count FROM items WHERE id = ?').pluck().get(service.id), 0);

  c.clock.advance(1);
  const updated = ok(c.call('services.update', { id: service.id, ...consulta, priceCents: 27550 }));
  assert.equal(updated.priceCents, 27550);
  const audit = lastAudit(c.db);
  assert.equal(audit.action, 'service_updated');
  assert.deepEqual(json(audit.before_value), { priceCents: 25000 });
  assert.deepEqual(json(audit.after_value), { priceCents: 27550 });
  const row = ok(c.call('audit.list', { action: 'service_updated' })).rows[0];
  assert.deepEqual([row.entity, row.targetName, row.actionLabel], ['service', 'Consulta general', 'Servicio cambiado']);

  // Un servicio no se cambia como producto, ni un producto como servicio.
  for (const id of [999, 0, 'x', null]) assert.match(c.call('services.update', { id, ...consulta }).message, /^No se encontró el servicio/);
  const categoria = ok(c.call('categories.create', { name: 'Medicinas' }));
  const unidad = ok(c.call('units.create', { name: 'pastilla' }));
  const product = ok(
    c.call('products.create', {
      code: 'MED-1',
      name: 'Meloxicam',
      categoryId: categoria.id,
      unitId: unidad.id,
      allowsFraction: false,
      tracksExpiry: true,
      costCents: 10,
      priceCents: 20,
    }),
  );
  assert.match(c.call('services.update', { id: product.id, ...consulta, code: 'MED-1' }).message, /^No se encontró el servicio/);
  assert.match(c.call('products.get', { id: service.id }).message, /^No se encontró el producto/);
  assert.equal(ok(c.call('products.list', { status: 'all' })).total, 1, 'la lista de productos no trae servicios');
});

test('desactivar no borra: sale de la lista de activos, se audita y se puede activar', async (t) => {
  const c = await ready(t);
  const service = ok(c.call('services.create', consulta));
  const off = ok(c.call('services.setActive', { id: service.id, active: false }));
  assert.equal(off.active, false);
  assert.deepEqual(
    [lastAudit(c.db).action, json(lastAudit(c.db).before_value), json(lastAudit(c.db).after_value)],
    ['service_deactivated', { active: true }, { active: false }],
  );
  const count = auditRows(c.db).length;
  ok(c.call('services.setActive', { id: service.id, active: false }));
  assert.equal(auditRows(c.db).length, count, 'desactivar dos veces no se audita dos veces');
  assert.equal(ok(c.call('services.list', {})).total, 0);
  assert.equal(ok(c.call('services.list', { status: 'inactive' })).rows[0].name, 'Consulta general');
  assert.equal(c.db.prepare('SELECT count(*) FROM items').pluck().get(), 1);
  assert.equal(ok(c.call('services.setActive', { id: service.id, active: true })).active, true);
  assert.equal(lastAudit(c.db).action, 'service_activated');
  assert.equal(c.call('services.setActive', { id: service.id, active: 'no' }).ok, false);
});

test('lista: busca por nombre o código sin tildes, escapa % y _, pagina y va a la página del nuevo', async (t) => {
  const c = await ready(t);
  for (let i = 1; i <= 30; i += 1)
    ok(
      c.call('services.create', {
        code: `S-${String(i).padStart(2, '0')}`,
        name: `Servicio ${String(i).padStart(2, '0')}`,
        priceCents: 100 * i,
      }),
    );
  ok(c.call('services.create', { code: 'BAN_1', name: 'Baño y corte 100%', priceCents: 30000 }));
  assert.deepEqual(
    ok(c.call('services.list', { search: 'BANO' })).rows.map((r) => r.code),
    ['BAN_1'],
  );
  assert.deepEqual(
    ok(c.call('services.list', { search: 'n_1' })).rows.map((r) => r.code),
    ['BAN_1'],
  );
  assert.equal(ok(c.call('services.list', { search: '%' })).total, 1);
  assert.equal(ok(c.call('services.list', { search: 's-1' })).total, 10);
  const first = ok(c.call('services.list', { pageSize: 10 }));
  assert.deepEqual([first.total, first.rows.length, first.page], [31, 10, 1]);
  const last = ok(c.call('services.create', { code: 'Z-1', name: 'Visita a domicilio', priceCents: 50000 }));
  assert.equal(ok(c.call('services.list', { pageSize: 10, showId: last.id })).page, 4);
  assert.equal(ok(c.call('services.list', { pageSize: 10, page: 2, showId: 99999 })).page, 2);
  const tooBig = ok(c.call('services.list', { page: 99, pageSize: 25 }));
  assert.equal(tooBig.page, 2);
});

test('el superadmin consulta servicios pero no los crea ni los cambia (RD-32)', async (t) => {
  const c = await ready(t);
  const service = ok(c.call('services.create', consulta));
  c.sessions.logout();
  await c.sessions.login({ username: 'moises', password: 'clave-super-1' });
  assert.equal(ok(c.call('services.list', {})).total, 1);
  const count = auditRows(c.db).length;
  for (const [name, args] of [
    ['services.create', { ...consulta, code: 'NUEVO' }],
    ['services.update', { id: service.id, ...consulta, priceCents: 1 }],
    ['services.setActive', { id: service.id, active: false }],
  ]) {
    const response = c.call(name, args);
    assert.deepEqual([response.ok, response.message], [false, FORBIDDEN], name);
  }
  assert.equal(auditRows(c.db).length, count);
});

test('la lista y Desactivar de servicios no tocan productos (kind), y con Todos los activos van primero', async (t) => {
  const c = await ready(t);
  const categoria = ok(c.call('categories.create', { name: 'Medicinas' }));
  const unidad = ok(c.call('units.create', { name: 'pastilla' }));
  const product = ok(
    c.call('products.create', {
      code: 'CON-1',
      name: 'Consulta en pastillas',
      categoryId: categoria.id,
      unitId: unidad.id,
      allowsFraction: false,
      tracksExpiry: false,
      costCents: 0,
      priceCents: 100,
    }),
  );
  const empty = ok(c.call('services.list', { status: 'all', search: 'consulta' }));
  assert.deepEqual([empty.total, empty.rows, empty.anyService], [0, [], false], 'un producto no cuenta como servicio');
  assert.equal(ok(c.call('services.list', { status: 'all', showId: product.id, page: 1 })).page, 1);

  const count = auditRows(c.db).length;
  const response = c.call('services.setActive', { id: product.id, active: false });
  assert.deepEqual([response.ok, response.message], [false, 'No se encontró el servicio. Volver a cargar la lista de servicios.']);
  assert.equal(ok(c.call('products.get', { id: product.id })).active, true, 'el producto sigue activo');
  assert.equal(auditRows(c.db).length, count);

  const zeta = ok(c.call('services.create', { ...consulta, code: 'Z', name: 'Zeta' }));
  const alfa = ok(c.call('services.create', { ...consulta, code: 'A', name: 'Alfa' }));
  ok(c.call('services.create', { ...consulta, code: 'M', name: 'Media' }));
  ok(c.call('services.setActive', { id: alfa.id, active: false }));
  const all = ok(c.call('services.list', { status: 'all' }));
  assert.deepEqual(
    all.rows.map((r) => r.name),
    ['Media', 'Zeta', 'Alfa'],
    'activos por nombre y después los desactivados',
  );
  assert.equal(
    all.rows.find((r) => r.id === product.id),
    undefined,
  );
  // Sin activos que mostrar, la lista avisa que sí hay servicios, desactivados.
  ok(c.call('services.setActive', { id: zeta.id, active: false }));
  ok(c.call('services.setActive', { id: all.rows[0].id, active: false }));
  const none = ok(c.call('services.list', {}));
  assert.deepEqual([none.total, none.anyService], [0, true]);
});

test('con showId y los filtros puestos, la lista va a la página del servicio solo si los filtros lo dejan ver', async (t) => {
  const c = await ready(t);
  for (let i = 1; i <= 12; i += 1)
    ok(c.call('services.create', { code: `B-${i}`, name: `Baño ${String(i).padStart(2, '0')}`, priceCents: 100 }));
  const corte = ok(c.call('services.create', { code: 'C-1', name: 'Corte', priceCents: 100 }));
  assert.equal(ok(c.call('services.list', { pageSize: 10, page: 1, showId: corte.id })).page, 2);
  const searched = ok(c.call('services.list', { pageSize: 10, page: 2, search: 'baño', showId: corte.id }));
  assert.deepEqual([searched.page, searched.total], [2, 12], 'con la búsqueda no aparece: se queda en la página');
  assert.equal(ok(c.call('services.list', { pageSize: 10, page: 1, status: 'inactive', showId: corte.id })).page, 1);
});
