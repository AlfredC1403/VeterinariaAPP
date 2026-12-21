import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { launchTemp, readDb } from './helpers.js';
import { openCash } from '../../src/main/cash.js';
import { edgeMedians, median } from '../../herramientas/prueba-larga/medicion.js';
import { prepareCatalog, soak } from '../../herramientas/prueba-larga/recorrido.js';

// Versión corta de herramientas/prueba-larga/correr.js: dos minutos y medio con una venta por segundo. Los márgenes son
// holgados porque el CI de Windows es lento y variable; una fuga por venta o por pantalla los pasa igual en 150 ventas.
const DURATION_MS = 150000;
const WARMUP_MINUTES = 0.5;

test(
  'larga duración acelerada: la memoria y los nodos no crecen con las ventas y la última venta no es más lenta',
  { timeout: 360000 },
  async (t) => {
    const { app, page } = await launchTemp(t, { user: 'cajero' });
    await prepareCatalog(page);
    const run = await soak({ app, page, durationMs: DURATION_MS, saleEveryMs: 1000, sampleEveryMs: 10000, visitEverySales: 10 });
    assert.equal(run.aborted, null);
    assert.deepEqual(run.failures, []);
    assert.ok(run.saleTimes.length >= 50, `Solo hubo ${run.saleTimes.length} ventas`);
    assert.ok(run.visitTimes.length >= 3, `Solo hubo ${run.visitTimes.length} recorridos de pantallas`);

    const settled = run.samples.filter((s) => s.elapsedHours * 60 >= WARMUP_MINUTES);
    assert.ok(settled.length >= 6, `Solo hubo ${settled.length} muestras después del calentamiento`);
    const start = settled.slice(0, 3);
    const end = settled.slice(-3);
    const at = (samples, key) => median(samples.map((s) => s[key]));
    const report = JSON.stringify(
      run.samples.map(({ minute, rendererHeapMb, mainHeapMb, domNodes, jsListeners }) => ({
        minute,
        rendererHeapMb,
        mainHeapMb,
        domNodes,
        jsListeners,
      })),
    );

    // La memoria ya recolectada del final no pasa en más de 25 % la del principio, con 2 MB de margen para cachés.
    for (const key of ['rendererHeapMb', 'mainHeapMb']) {
      assert.ok(at(end, key) <= at(start, key) * 1.25 + 2, `${key} creció: ${report}`);
    }
    // Cada venta deja la misma pantalla vacía: cientos de nodos o listeners de más serían una fuga por venta.
    assert.ok(at(end, 'domNodes') <= at(start, 'domNodes') * 1.1 + 50, `Los nodos crecieron: ${report}`);
    assert.ok(at(end, 'jsListeners') <= at(start, 'jsListeners') * 1.1 + 20, `Los listeners crecieron: ${report}`);

    const { first, last } = edgeMedians(run.saleTimes);
    assert.ok(last <= first * 2 + 200, `La venta pasó de ${Math.round(first)} ms a ${Math.round(last)} ms`);
  },
);

test('larga duración: si pasa la medianoche, cierra la caja de ayer, abre la de hoy y sigue vendiendo', async (t) => {
  const { app, page, dataDir } = await launchTemp(t, {
    user: 'cajero',
    cash: false,
    seed: (db) => {
      const cashier = db.prepare("SELECT id, username, role FROM users WHERE role = 'cajero'").get();
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
      openCash(db, { ...cashier, active: true }, { id: crypto.randomUUID(), openingFundCents: 50000 }, { now: () => yesterday });
    },
  });
  // El aviso de la caja de ayer sale al entrar; a medianoche la app ya está abierta y no lo muestra.
  const stale = page.getByRole('dialog', { name: 'Caja de otro día abierta' });
  await stale.waitFor();
  await page.keyboard.press('Escape');
  await stale.waitFor({ state: 'detached' });
  await prepareCatalog(page);
  const run = await soak({ app, page, durationMs: 3000, saleEveryMs: 1000, sampleEveryMs: 60000, visitEverySales: 100 });
  assert.equal(run.aborted, null);
  assert.ok(run.saleTimes.length >= 1);
  assert.deepEqual(readDb(dataDir, 'SELECT counted_cash_cents AS counted, expected_cash_cents AS expected FROM cash_closings'), [
    { counted: 50000, expected: 50000 },
  ]);
  assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM cash_sessions')[0].n, 2);
});

test('larga duración: al interrumpirla termina la venta en curso y devuelve lo medido, sin ventas fallidas', async (t) => {
  const { app, page } = await launchTemp(t, { user: 'cajero' });
  await prepareCatalog(page);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 4000);
  const started = Date.now();
  const run = await soak({
    app,
    page,
    durationMs: 60000,
    saleEveryMs: 1000,
    sampleEveryMs: 1000,
    visitEverySales: 100,
    signal: stop.signal,
  });
  assert.ok(Date.now() - started < 15000, 'La prueba siguió después de la interrupción');
  assert.ok(run.saleTimes.length >= 1);
  assert.ok(run.samples.length >= 1);
  assert.deepEqual(run.failures, []);
  assert.equal(run.aborted, null);
});
