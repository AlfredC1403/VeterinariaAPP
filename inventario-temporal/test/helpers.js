import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { createInitialSuperadmin } from '../src/services/users.js';
import { hashPassword } from '../src/auth/password.js';

// Base de datos desechable por archivo de prueba. TEST_DATABASE_URL apunta a un
// usuario con permiso para crear bases (por ejemplo postgres://postgres@localhost/postgres).
// Con `migrations: false` la base queda vacía para probar una migración desde un estado anterior.
export async function createTestDatabase({ migrations = true } = {}) {
  const adminUrl = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/postgres';
  const name = `inv_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const pool = createPool(url.toString());
  if (migrations) await migrate(pool);
  return {
    pool,
    url: url.toString(),
    async drop() {
      await pool.end();
      const c = new pg.Client({ connectionString: adminUrl });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

export const TEST_CONFIG = { secureCookies: false, sessionIdleMinutes: 30, timeZone: 'America/Tegucigalpa' };

export async function startServer(pool, config = TEST_CONFIG) {
  const server = createServer(createApp({ pool, config }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

// Cliente HTTP con su propia cookie de sesión, como un navegador.
export function client(baseUrl) {
  let cookie = '';
  async function request(method, path, body, headers = {}) {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0].endsWith('=') ? '' : setCookie.split(';')[0];
    const type = response.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await response.json() : await response.text();
    return { status: response.status, data, headers: response.headers };
  }
  return {
    get: (path, headers) => request('GET', path, undefined, headers),
    post: (path, body = {}, headers) => request('POST', path, body, headers),
    put: (path, body = {}, headers) => request('PUT', path, body, headers),
    async login(username, password) {
      const res = await request('POST', '/api/auth/login', { username, password });
      if (res.status !== 200) throw new Error(`login ${res.status} ${JSON.stringify(res.data)}`);
      return res;
    },
  };
}

// Datos base: superadmin, administrador de solo consulta, dos sucursales y un cajero en la primera.
export async function seed(pool) {
  const superadminId = await createInitialSuperadmin(pool, { username: 'super', fullName: 'Superadmin', password: 'super12345' });
  const ownerId = (
    await pool.query(`INSERT INTO users (username, full_name, password_hash, role) VALUES ('dueno', 'Dueño', $1, 'admin') RETURNING id`, [
      await hashPassword('dueno12345'),
    ])
  ).rows[0].id;
  const b1 = (await pool.query(`INSERT INTO branches (name) VALUES ('Sucursal A') RETURNING id`)).rows[0].id;
  const b2 = (await pool.query(`INSERT INTO branches (name) VALUES ('Sucursal B') RETURNING id`)).rows[0].id;
  const cashierId = (
    await pool.query(
      `INSERT INTO users (username, full_name, password_hash, role, branch_id) VALUES ('caja', 'Cajero A', $1, 'cashier', $2) RETURNING id`,
      [await hashPassword('caja12345'), b1],
    )
  ).rows[0].id;
  const categoryId = (await pool.query(`SELECT id FROM categories WHERE name = 'Medicinas'`)).rows[0].id;
  return { superadminId, ownerId, cashierId, b1, b2, categoryId };
}

export const newId = () => randomUUID();
