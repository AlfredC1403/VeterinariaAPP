import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { appWithCloud, businessDay, businessRows, cloudShop, testKeys } from './cloud-helpers.js';
import { createDailyBackup } from '../../src/main/backup.js';
import { LOG_SCREEN } from '../../src/main/cloud-backup/service.js';
import { restore } from '../../src/main/cloud-backup/restore.js';

// Plan, Fase 13, fila Sin internet nunca: un mes de uso diario sin que la nube responda nunca. Ninguna respuesta de la
// capa de datos falla, nada llega al log salvo las líneas internas del respaldo, y el registro de cambios no crece.

const changesLeft = (ctx) => ctx.c.db.prepare('SELECT count(*) FROM cloud_backup_changes').pluck().get();
const appErrors = (ctx) => ctx.c.db.prepare('SELECT count(*) FROM error_log WHERE screen IS NOT ?').pluck().get(LOG_SCREEN);

test('un mes sin cuenta de nube: todo responde bien, nada usa la red y el registro de cambios queda vacío', async (t) => {
  const ctx = await cloudShop(t, { connect: false });
  const app = appWithCloud(ctx);
  const customer = await app.call('customers.create', { name: 'Ana Castro', creditLimitCents: 10_000_000 });
  for (let day = 1; day <= 31; day += 1) {
    await businessDay(ctx, app, day, customer);
    assert.equal(await createDailyBackup({ db: ctx.c.db, dir: path.join(ctx.dir, 'copias'), now: ctx.clock.now() }), true);
    assert.equal(changesLeft(ctx), 0, `día ${day}`);
    assert.equal(ctx.service.status().queueCount, 0);
  }
  assert.equal(ctx.drive.requests.length, 0);
  assert.deepEqual(ctx.logged, []);
  assert.deepEqual(app.appLogged, []);
  assert.equal(appErrors(ctx), 0);
  assert.equal(ctx.c.db.prepare('SELECT count(*) FROM cash_closings').pluck().get(), 31);
  assert.equal(ctx.c.db.prepare('SELECT count(*) FROM sales').pluck().get(), 31 * 5);
});

test('un mes con la cuenta conectada al instalar y sin red desde entonces: solo líneas internas y la cola acotada', async (t) => {
  const ctx = await cloudShop(t);
  ctx.drive.down = true;
  const app = appWithCloud(ctx);
  const customer = await app.call('customers.create', { name: 'Ana Castro', creditLimitCents: 10_000_000 });
  const queueSizes = [];
  for (let day = 1; day <= 40; day += 1) {
    await businessDay(ctx, app, day, customer);
    assert.equal(await createDailyBackup({ db: ctx.c.db, dir: path.join(ctx.dir, 'copias'), now: ctx.clock.now() }), true);
    // Cada paquete se lleva los cambios del registro: no queda nada pendiente después del cierre.
    assert.equal(changesLeft(ctx), 0, `día ${day}`);
    queueSizes.push(ctx.service.status().queueCount);
  }
  assert.deepEqual(app.appLogged, []);
  assert.equal(appErrors(ctx), 0);
  // Los fallos de red van solo al log interno del respaldo, una línea por problema y día como mucho.
  assert.ok(ctx.logged.length >= 1);
  assert.ok(ctx.logged.every((entry) => entry.screen === LOG_SCREEN && entry.source === 'main'));
  assert.ok(ctx.logged.length <= 40, `${ctx.logged.length} líneas`);
  // Tres paquetes al día; a los 30 días la cola se reemplaza por una copia base y vuelve a empezar.
  assert.ok(Math.max(...queueSizes) <= 30 * 3, `cola máxima ${Math.max(...queueSizes)}`);
  assert.ok(queueSizes[30] <= 3, `cola del día 31: ${queueSizes[30]}`);
  assert.equal(ctx.service.queue.list()[0].kind, 'base');

  // Lo que espera en la cola alcanza para restaurar la base completa.
  const out = path.join(ctx.dir, 'desde-la-cola.db');
  await restore({
    files: ctx.service.queue.list().map((item) => ctx.service.queue.file(item.name)),
    privateKey: testKeys().privateKey,
    outFile: out,
    workDir: path.join(ctx.dir, 'trabajo'),
  });
  assert.deepEqual(businessRows(out), businessRows(ctx.c.file));
});
