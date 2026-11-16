import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditRows, loginReady, preparedDb } from './helpers.js';
import { FORBIDDEN } from '../../src/main/auth/sessions.js';

async function signedIn(t, username = 'cajero') {
  const ctx = await preparedDb(t);
  const { user } = await loginReady(ctx.sessions, username);
  return { ...ctx, user };
}

const ok = (response) => {
  assert.equal(response.ok, true, response.message);
  return response.value;
};
const lastAudit = (db) => auditRows(db).at(-1);

for (const [kind, api, noun] of [
  ['category', 'categories', 'categoría'],
  ['unit', 'units', 'unidad'],
]) {
  test(`${noun}: crear, cambiar nombre, desactivar y activar, con su auditoría`, async (t) => {
    const { db, api: call, user, clock } = await signedIn(t);
    const created = ok(call.call(`${api}.create`, { name: '  Frasco   Grande ' }));
    assert.equal(created.name, kind === 'unit' ? 'frasco grande' : 'Frasco Grande');
    assert.equal(created.active, true);
    let audit = lastAudit(db);
    assert.deepEqual(
      [audit.action, audit.entity, audit.entity_id, audit.user_id, JSON.parse(audit.after_value).name],
      [`${kind}_created`, kind, String(created.id), user.id, created.name],
    );

    clock.advance(1);
    const renamed = ok(call.call(`${api}.rename`, { id: created.id, name: 'Bolsa' }));
    assert.equal(renamed.name, kind === 'unit' ? 'bolsa' : 'Bolsa');
    audit = lastAudit(db);
    assert.equal(audit.action, `${kind}_updated`);
    assert.deepEqual([JSON.parse(audit.before_value).name, JSON.parse(audit.after_value).name], [created.name, renamed.name]);

    // El mismo nombre no guarda ni audita.
    const count = auditRows(db).length;
    ok(call.call(`${api}.rename`, { id: created.id, name: renamed.name }));
    assert.equal(auditRows(db).length, count);

    const off = ok(call.call(`${api}.setActive`, { id: created.id, active: false }));
    assert.equal(off.active, false);
    assert.equal(lastAudit(db).action, `${kind}_deactivated`);
    ok(call.call(`${api}.setActive`, { id: created.id, active: false }));
    assert.equal(auditRows(db).length, count + 1, 'desactivar dos veces audita una sola');
    assert.equal(ok(call.call(`${api}.setActive`, { id: created.id, active: true })).active, true);
    assert.equal(lastAudit(db).action, `${kind}_activated`);

    // Nada se borra (RD-27): la fila sigue en la tabla.
    assert.equal(db.prepare(`SELECT count(*) FROM ${api}`).pluck().get(), 1);
  });

  test(`${noun}: avisos junto al campo y nombres repetidos sin tildes ni mayúsculas`, async (t) => {
    const { api: call } = await signedIn(t, 'administrador');
    const empty = call.call(`${api}.create`, { name: '   ' });
    assert.deepEqual([empty.ok, empty.field, empty.message], [false, 'name', `Ingresar el nombre de la ${noun}.`]);
    assert.equal(call.call(`${api}.create`, { name: 'x'.repeat(61) }).message, 'El nombre admite hasta 60 caracteres.');
    assert.equal(call.call(`${api}.create`, {}).field, 'name');

    const galon = ok(call.call(`${api}.create`, { name: 'Galón' }));
    const same = call.call(`${api}.create`, { name: 'GALON' });
    assert.equal(same.field, 'name');
    assert.match(same.message, new RegExp(`^Ya existe una ${noun} con ese nombre`));

    const other = ok(call.call(`${api}.create`, { name: 'Litro' }));
    assert.match(call.call(`${api}.rename`, { id: other.id, name: 'galon' }).message, new RegExp(`^Ya existe otra ${noun}`));
    // Cambiar solo mayúsculas o tildes del propio nombre sí se puede.
    assert.equal(ok(call.call(`${api}.rename`, { id: galon.id, name: 'galon' })).name, 'galon');

    ok(call.call(`${api}.setActive`, { id: galon.id, active: false }));
    assert.match(call.call(`${api}.create`, { name: 'Galón' }).message, /desactivada con ese nombre\. Activarla/);

    // La ñ no se iguala a la n: "año" y "ano" son nombres distintos, pero "AÑO" repite "año".
    ok(call.call(`${api}.create`, { name: 'ano' }));
    ok(call.call(`${api}.create`, { name: 'año' }));
    assert.equal(call.call(`${api}.create`, { name: 'AÑO' }).field, 'name');

    for (const id of [999, 0, -1, 1.5, '1', null]) {
      const missing = call.call(`${api}.rename`, { id, name: 'Otro' });
      assert.equal(missing.ok, false);
      assert.match(missing.message, /^No se encontró la/);
    }
  });

  test(`${noun}: la lista pone las activas primero, por nombre, con paginación`, async (t) => {
    const { api: call } = await signedIn(t);
    for (const name of ['Zeta', 'alfa', 'Ñandú', 'Beta']) ok(call.call(`${api}.create`, { name }));
    const beta = ok(call.call(`${api}.list`, {})).rows.find((r) => r.name.toLowerCase() === 'beta');
    ok(call.call(`${api}.setActive`, { id: beta.id, active: false }));
    const list = ok(call.call(`${api}.list`, {}));
    assert.deepEqual(
      list.rows.map((r) => r.name.toLowerCase()),
      ['alfa', 'ñandú', 'zeta', 'beta'],
    );
    assert.deepEqual([list.total, list.page, list.pageSize], [4, 1, 25]);
    const page = ok(call.call(`${api}.list`, { page: 9, pageSize: 10 }));
    assert.deepEqual([page.page, page.pageSize, page.rows.length], [1, 10, 4]);
  });

  test(`${noun}: la ñ va entre la n y la o, y showId lleva a la página de ese registro`, async (t) => {
    const { api: call } = await signedIn(t);
    for (const name of ['Oso', 'Nube', 'Ñandú', 'Nz']) ok(call.call(`${api}.create`, { name }));
    assert.deepEqual(
      ok(call.call(`${api}.list`, {})).rows.map((r) => r.name.toLowerCase()),
      ['nube', 'nz', 'ñandú', 'oso'],
    );
    for (let i = 10; i < 22; i += 1) ok(call.call(`${api}.create`, { name: `A${i}` }));
    const last = ok(call.call(`${api}.create`, { name: 'Zeta' }));
    // 17 registros: con 10 por página, Zeta es la última de la página 2 aunque se pida la 1.
    const shown = ok(call.call(`${api}.list`, { page: 1, pageSize: 10, showId: last.id }));
    assert.deepEqual([shown.page, shown.rows.length, shown.rows.at(-1).id], [2, 7, last.id]);
    const first = ok(call.call(`${api}.list`, { page: 2, pageSize: 10, showId: ok(call.call(`${api}.list`, {})).rows[0].id }));
    assert.equal(first.page, 1);
    // Un id que no existe o que no es un número deja la página pedida.
    for (const showId of [999, '1', null, 1.5]) assert.equal(ok(call.call(`${api}.list`, { page: 2, pageSize: 10, showId })).page, 2);
  });

  test(`${noun}: el superadmin la consulta pero no la cambia, ni por la capa de datos (RD-32)`, async (t) => {
    const ctx = await preparedDb(t);
    await loginReady(ctx.sessions, 'cajero');
    const id = ok(ctx.api.call(`${api}.create`, { name: 'Uno' })).id;
    ctx.sessions.logout();
    await ctx.sessions.login({ username: 'moises', password: 'clave-super-1' });
    assert.equal(ok(ctx.api.call(`${api}.list`, {})).total, 1);
    const count = auditRows(ctx.db).length;
    for (const [name, args] of [
      [`${api}.create`, { name: 'Dos' }],
      [`${api}.rename`, { id, name: 'Dos' }],
      [`${api}.setActive`, { id, active: false }],
    ]) {
      const response = ctx.api.call(name, args);
      assert.equal(response.ok, false, name);
      assert.equal(response.message, FORBIDDEN);
    }
    assert.equal(ok(ctx.api.call(`${api}.list`, {})).rows[0].name.toLowerCase(), 'uno');
    assert.equal(auditRows(ctx.db).length, count);
  });

  test(`${noun}: sin sesión no se consulta ni se cambia`, async (t) => {
    const { api: call } = await preparedDb(t);
    assert.equal(call.call(`${api}.list`, {}).code, 'session_closed');
    assert.equal(call.call(`${api}.create`, { name: 'Uno' }).code, 'session_closed');
  });
}

test('la auditoría muestra el nombre de hoy de la categoría o unidad afectada', async (t) => {
  const { api: call } = await signedIn(t, 'administrador');
  const category = ok(call.call('categories.create', { name: 'Medicina' }));
  ok(call.call('categories.rename', { id: category.id, name: 'Medicinas' }));
  ok(call.call('units.create', { name: 'libra' }));
  const rows = ok(call.call('audit.list', {})).rows;
  const [unit, renamed, created] = rows;
  assert.deepEqual([unit.entity, unit.targetName, unit.targetId], ['unit', 'libra', null]);
  assert.deepEqual(
    [renamed.action, renamed.targetName, renamed.before.name, renamed.after.name],
    ['category_updated', 'Medicinas', 'Medicina', 'Medicinas'],
  );
  assert.equal(created.actionLabel, 'Categoría creada');
});
