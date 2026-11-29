import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { migrate } from '../../src/main/db/migrate.js';
import { createSessions, runSetup } from '../../src/main/auth/sessions.js';
import { createApi } from '../../src/main/api.js';

export const PASSWORDS = { superadmin: 'clave-super-1', administrador: 'clave-admin-1', cajero: 'clave-cajero-1' };

// Reloj que la prueba adelanta a mano, para la inactividad y los bloqueos.
export function fakeClock(start = '2026-11-15T15:00:00.000Z') {
  let time = new Date(start).getTime();
  return {
    now: () => new Date(time),
    advance: (minutes) => {
      time += minutes * 60_000;
    },
  };
}

// Base con las migraciones del repositorio y, si se pide, la computadora ya preparada. Sin file, queda en memoria.
export async function preparedDb(t, { setup = true, clock = fakeClock(), printer, reportFiles, file = ':memory:' } = {}) {
  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  t.after(() => db.close());
  migrate(db);
  if (setup) {
    await runSetup(
      db,
      {
        branchName: 'Principal',
        superadminUsername: 'moises',
        superadminPassword: PASSWORDS.superadmin,
        adminPassword: PASSWORDS.administrador,
        cashierPassword: PASSWORDS.cajero,
      },
      { now: clock.now },
    );
  }
  const sessions = createSessions({ db, now: clock.now });
  const logged = [];
  const api = createApi({ db, version: '0.1.0', logError: (entry) => logged.push(entry), sessions, printer, reportFiles, now: clock.now });
  return { db, sessions, api, clock, logged };
}

export const auditRows = (db) => db.prepare('SELECT * FROM audit_log ORDER BY id').all();

// Entra con el usuario y, si tiene la clave inicial, la cambia para quedar con acceso completo.
export async function loginReady(sessions, username, password = PASSWORDS[username]) {
  const { user } = await sessions.login({ username, password });
  if (!user.mustChangePassword) return { user, password };
  const next = `${password}-nueva`;
  await sessions.changePassword({ currentPassword: password, newPassword: next });
  return { user: sessions.status().user, password: next };
}

// Abre la caja de hoy con el fondo dado: sin ella no se vende ni se abona (plan, Fase 7).
export function openCashToday(api, openingFundCents = 0) {
  const response = api.call('cash.open', { id: crypto.randomUUID(), openingFundCents });
  if (!response.ok) throw new Error(response.message);
  return response.value.session;
}
