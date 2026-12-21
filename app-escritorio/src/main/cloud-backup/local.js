import crypto from 'node:crypto';
import fs from 'node:fs';
import { removeTemp } from '../backup.js';
import { forgetChanges, pendingChanges, readPackage, schemaVersion } from './changes.js';
import { itemName } from './queue.js';
import { sealFile } from './envelope.js';

const DAY = 24 * 60 * 60 * 1000;
const locks = new WeakMap();

// Un paquete o una copia base a la vez por base: dos a la vez tomarían el mismo número.
function exclusive(db, run) {
  const previous = locks.get(db) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(run);
  locks.set(db, next);
  return next;
}

export function readState(db) {
  const row = db.prepare('SELECT * FROM cloud_backup_state WHERE id = 1').get();
  return {
    installId: row.install_id,
    nextSeq: row.next_seq,
    lastPackageAt: row.last_package_at,
    baseSeq: row.base_seq,
    baseAt: row.base_at,
    baseSchema: row.base_schema,
    needsBase: row.needs_base === 1,
    rateLimitKbps: row.rate_limit_kbps,
    confirmedName: row.confirmed_name,
    confirmedAt: row.confirmed_at,
  };
}

// Toca una copia base nueva: nunca hubo una, se pidió, cambió la estructura de la base (un paquete no aplica sobre
// una copia de otra versión) o pasó el mes.
export function baseDue(db, now, { maxAgeDays = 30 } = {}) {
  const state = readState(db);
  if (state.needsBase || state.baseSeq === null) return true;
  if (state.baseSchema !== schemaVersion(db)) return true;
  return now.getTime() - new Date(state.baseAt).getTime() >= maxAgeDays * DAY;
}

// Sin cuenta configurada no se arma nada: el registro de cambios se vacía y la primera subida será una copia base.
export function discardChanges(db) {
  db.transaction(() => {
    db.prepare('DELETE FROM cloud_backup_changes').run();
    db.prepare('UPDATE cloud_backup_state SET needs_base = 1 WHERE id = 1').run();
  })();
}

export function requestBase(db) {
  db.prepare('UPDATE cloud_backup_state SET needs_base = 1 WHERE id = 1').run();
}

function meta(db, kind, seq, now) {
  return { kind, seq, installId: readState(db).installId, createdAt: now.toISOString(), schemaVersion: schemaVersion(db) };
}

// Arma el paquete de cambios y lo deja en la cola. Sin cambios no arma nada, salvo uno al día: así el script de
// revisión distingue una sucursal sin ventas de una que dejó de subir.
// Si cambió la estructura de la base desde la última copia, arma una copia base en lugar del paquete.
export function makePackage(args) {
  return exclusive(args.db, () => {
    const state = readState(args.db);
    return state.baseSchema !== null && state.baseSchema !== schemaVersion(args.db) ? buildBase(args) : buildPackage(args);
  });
}

async function buildPackage({ db, queue, publicKeyPem, now = new Date() }) {
  const state = readState(db);
  const quietDay = state.lastPackageAt && now.getTime() - new Date(state.lastPackageAt).getTime() < DAY;
  if (pendingChanges(db) === 0 && quietDay) return null;
  const { lastChangeId, payload } = readPackage(db);
  const seq = state.nextSeq;
  const name = itemName('paquete', seq);
  await sealFile({
    source: Buffer.from(JSON.stringify(payload)),
    file: queue.file(name),
    meta: meta(db, 'paquete', seq, now),
    publicKeyPem,
  });
  stamp(queue, name, now);
  recordOrDrop(queue, name, () =>
    db.transaction(() => {
      forgetChanges(db, lastChangeId);
      db.prepare('UPDATE cloud_backup_state SET next_seq = ?, last_package_at = ? WHERE id = 1').run(seq + 1, now.toISOString());
    })(),
  );
  return name;
}

// La antigüedad en la cola sale de la fecha del archivo: queda la hora en que se armó, con el mismo reloj que el resto.
function stamp(queue, name, now) {
  fs.utimesSync(queue.file(name), now, now);
}

// Si no se puede anotar el archivo ya sellado, se quita de la cola: su número se vuelve a usar en el siguiente.
function recordOrDrop(queue, name, record) {
  try {
    record();
  } catch (error) {
    queue.remove(name);
    throw error;
  }
}

// Un archivo con número igual o mayor que el siguiente quedó de un corte de luz entre guardarlo y anotarlo:
// sus cambios siguen en el registro y van a salir en el próximo paquete con ese mismo número.
export function dropUnrecorded(db, queue) {
  const { nextSeq } = readState(db);
  for (const item of queue.list()) if (item.seq >= nextSeq) queue.remove(item.name);
}

// Copia completa de la base, comprimida y cifrada. Cubre todo lo que hay en los paquetes con número menor; lo que
// cambie durante la copia va igual en el próximo paquete, que vuelve a aplicar esas filas con su último valor.
export function makeBase(args) {
  return exclusive(args.db, () => buildBase(args));
}

async function buildBase({ db, queue, publicKeyPem, now = new Date() }) {
  const seq = readState(db).nextSeq;
  const name = itemName('base', seq);
  const temp = queue.file(`${name}.${crypto.randomUUID()}.db.tmp`);
  const schema = schemaVersion(db);
  try {
    await db.backup(temp);
    await sealFile({ source: temp, file: queue.file(name), meta: meta(db, 'base', seq, now), publicKeyPem });
  } finally {
    removeTemp(temp);
  }
  stamp(queue, name, now);
  recordOrDrop(queue, name, () =>
    db
      .prepare(
        'UPDATE cloud_backup_state SET next_seq = ?, base_seq = ?, base_at = ?, last_package_at = ?, base_schema = ?, needs_base = 0 WHERE id = 1',
      )
      .run(seq + 1, seq, now.toISOString(), now.toISOString(), schema),
  );
  return name;
}
