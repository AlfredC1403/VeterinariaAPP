import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase } from '../helpers.js';
import { migrate } from '../../src/db/migrate.js';

test('migración 008: las unidades pasan a una tabla con las de siempre y las que ya usan los productos', async () => {
  const legacy = await createTestDatabase({ migrations: false });
  const dir = await mkdtemp(join(tmpdir(), 'migraciones-'));
  try {
    const source = fileURLToPath(new URL('../../migrations/', import.meta.url));
    const all = (await readdir(source)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of all.filter((f) => f < '008')) await copyFile(join(source, file), join(dir, file));
    await migrate(legacy.pool, dir + '/');
    const one = async (sql, params) => (await legacy.pool.query(sql, params)).rows[0];
    const branchId = (await one(`INSERT INTO branches (name) VALUES ('A') RETURNING id`)).id;
    const userId = (
      await one(`INSERT INTO users (username, full_name, password_hash, role) VALUES ('s', 's', 'x', 'superadmin') RETURNING id`)
    ).id;
    const categoryId = (await one('SELECT id FROM categories LIMIT 1')).id;
    for (const unit of ['onza', 'unidad', 'galón', 'galon']) {
      await legacy.pool.query(`INSERT INTO products (name, category_id, unit, created_by, branch_id) VALUES ($1, $2, $1, $3, $4)`, [
        unit,
        categoryId,
        userId,
        branchId,
      ]);
    }

    assert.ok((await migrate(legacy.pool)).includes('008_units.sql'));
    const { rows } = await legacy.pool.query('SELECT name FROM units ORDER BY name');
    // galón y galon son la misma unidad para el índice: queda una sola, cualquiera de las dos.
    assert.deepEqual(
      rows.map((r) => r.name.replace('ó', 'o')),
      ['caja', 'dosis', 'frasco', 'galon', 'kilogramo', 'libra', 'mililitro', 'onza', 'tableta', 'unidad'],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
    await legacy.drop();
  }
});
