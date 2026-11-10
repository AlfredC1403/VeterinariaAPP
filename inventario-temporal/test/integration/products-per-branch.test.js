import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, newId } from '../helpers.js';
import { migrate } from '../../src/db/migrate.js';
import { withCurrentProductId } from '../../src/services/inventory.js';

test('migración 006: un producto usado en varias sucursales queda copiado en cada una con sus lotes, precios y operaciones', async () => {
  const legacy = await createTestDatabase({ migrations: false });
  const dir = await mkdtemp(join(tmpdir(), 'migraciones-'));
  try {
    const source = fileURLToPath(new URL('../../migrations/', import.meta.url));
    const all = (await readdir(source)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of all.filter((f) => f < '006')) await copyFile(join(source, file), join(dir, file));
    await migrate(legacy.pool, dir + '/');
    const q = (sql, params) => legacy.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    const branch = async (name, active = true) =>
      (await one('INSERT INTO branches (name, active) VALUES ($1, $2) RETURNING id', [name, active])).id;
    const a = await branch('A');
    const b = await branch('B');
    const c = await branch('C');
    await branch('Cerrada', false);
    const user = async (username, role, branchId = null) =>
      (
        await one(`INSERT INTO users (username, full_name, password_hash, role, branch_id) VALUES ($1, $1, 'x', $2, $3) RETURNING id`, [
          username,
          role,
          branchId,
        ])
      ).id;
    const cashierB = await user('caja.b', 'cashier', b);
    const superadmin = await user('super', 'superadmin');
    const categoryId = (await one('SELECT id FROM categories LIMIT 1')).id;
    const product = async (name, code, createdBy) =>
      (
        await one(`INSERT INTO products (name, code, category_id, unit, created_by) VALUES ($1, $2, $3, 'unidad', $4) RETURNING id`, [
          name,
          code,
          categoryId,
          createdBy,
        ])
      ).id;
    const shared = await product('Compartido', 'C-1', cashierB);
    const unused = await product('Sin uso', null, superadmin);
    const onlyC = await product('Solo en C', null, superadmin);

    // Movimientos en A y en B del producto compartido, con una anulación en A.
    async function entry(productId, branchId, quantity) {
      const batch = await one(
        `INSERT INTO batches (product_id, branch_id) VALUES ($1, $2)
         ON CONFLICT (product_id, branch_id, coalesce(lower(lot_code), ''), coalesce(expires_on, 'infinity'::date))
         DO UPDATE SET lot_code = excluded.lot_code RETURNING id`,
        [productId, branchId],
      );
      const op = newId();
      await q(`INSERT INTO operations (id, branch_id, product_id, kind, reason, user_id) VALUES ($1, $2, $3, 'entry', 'Compra', $4)`, [
        op,
        branchId,
        productId,
        superadmin,
      ]);
      await q('INSERT INTO movements (operation_id, batch_id, quantity) VALUES ($1, $2, $3)', [op, batch.id, quantity]);
      return { op, batch: batch.id };
    }
    const inA = await entry(shared, a, '5');
    await entry(shared, b, '3');
    await entry(onlyC, c, '1');
    const voidId = newId();
    await q(
      `INSERT INTO operations (id, branch_id, product_id, kind, reason, voids_operation_id, user_id) VALUES ($1, $2, $3, 'void', 'Error', $4, $5)`,
      [voidId, a, shared, inA.op, superadmin],
    );
    await q('INSERT INTO movements (operation_id, batch_id, quantity) VALUES ($1, $2, -5)', [voidId, inA.batch]);
    await q('INSERT INTO product_prices (product_id, branch_id, sale_price_cents) VALUES ($1, $2, 1000), ($1, $3, 1200)', [shared, a, b]);

    assert.equal((await migrate(legacy.pool))[0], '006_products_per_branch.sql');

    const copies = (await q('SELECT id, branch_id FROM products WHERE name = $1 ORDER BY branch_id = $2 DESC', ['Compartido', b])).rows;
    assert.equal(copies.length, 2);
    // El id original se queda en la sucursal del cajero que lo creó.
    assert.deepEqual(copies[0], { id: shared, branch_id: b });
    const copyA = copies[1];
    assert.equal(copyA.branch_id, a);
    assert.notEqual(copyA.id, shared);
    const stockOf = async (productId, branchId) =>
      (
        await one(
          `SELECT coalesce(sum(m.quantity), 0)::text AS stock FROM batches bt LEFT JOIN movements m ON m.batch_id = bt.id
            WHERE bt.product_id = $1 AND bt.branch_id = $2`,
          [productId, branchId],
        )
      ).stock;
    assert.equal(await stockOf(shared, b), '3.000');
    assert.equal(await stockOf(copyA.id, a), '0.000');
    assert.equal(await stockOf(shared, a), '0');
    const opsA = (await q('SELECT kind, product_id FROM operations WHERE branch_id = $1 ORDER BY kind', [a])).rows;
    assert.deepEqual(opsA, [
      { kind: 'entry', product_id: copyA.id },
      { kind: 'void', product_id: copyA.id },
    ]);
    const prices = (await q('SELECT product_id, branch_id, sale_price_cents FROM product_prices ORDER BY sale_price_cents')).rows;
    assert.deepEqual(
      prices.map((p) => [p.product_id, p.branch_id, Number(p.sale_price_cents)]),
      [
        [copyA.id, a, 1000],
        [shared, b, 1200],
      ],
    );

    // Sin uso y creado por el superadmin: estaba en todas, queda en las tres activas.
    const unusedCopies = (await q('SELECT branch_id FROM products WHERE name = $1', ['Sin uso'])).rows.map((r) => r.branch_id).sort();
    assert.deepEqual(unusedCopies, [a, b, c].sort());
    assert.ok((await q('SELECT 1 FROM products WHERE id = $1', [unused])).rows.length);
    // Usado solo en C: no se copia.
    assert.deepEqual((await q('SELECT id, branch_id FROM products WHERE name = $1', ['Solo en C'])).rows, [{ id: onlyC, branch_id: c }]);

    // Lo registrado sin internet antes del cambio, con el id viejo, pasa a la copia de su sucursal.
    const actor = { id: superadmin, branchId: null };
    assert.equal((await withCurrentProductId(legacy.pool, actor, { productId: shared, branchId: a })).productId, copyA.id);
    assert.equal((await withCurrentProductId(legacy.pool, actor, { productId: shared, branchId: b })).productId, shared);
    const cashierActor = { id: cashierB, branchId: b };
    assert.equal((await withCurrentProductId(legacy.pool, cashierActor, { productId: shared })).productId, shared);

    // Las operaciones siguen sin poder editarse y el nombre se puede repetir en otra sucursal, no en la misma.
    await assert.rejects(q(`UPDATE operations SET reason = 'x'`), /no admite cambios/);
    await assert.rejects(product('Compartido', null, superadmin), /null value in column "branch_id"/);
    await assert.rejects(
      q(`INSERT INTO products (name, category_id, unit, created_by, branch_id) VALUES ('compartido', $1, 'unidad', $2, $3)`, [
        categoryId,
        superadmin,
        b,
      ]),
      /products_branch_name_key/,
    );
    await q(
      `INSERT INTO products (name, code, category_id, unit, created_by, branch_id) VALUES ('Compartido', 'C-1', $1, 'unidad', $2, $3)`,
      [categoryId, superadmin, c],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
    await legacy.drop();
  }
});
