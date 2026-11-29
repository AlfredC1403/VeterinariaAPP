import fs from 'node:fs';
import { forgetChanges, pendingChanges, readPackage, schemaVersion } from './changes.js';
import { itemName } from './queue.js';
import { sealFile } from './envelope.js';

const DAY = 24 * 60 * 60 * 1000;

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
export async function makePackage({ db, queue, publicKeyPem, now = new Date() }) {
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
  db.transaction(() => {
    forgetChanges(db, lastChangeId);
    db.prepare('UPDATE cloud_backup_state SET next_seq = ?, last_package_at = ? WHERE id = 1').run(seq + 1, now.toISOString());
  })();
  return name;
}

// Copia completa de la base, comprimida y cifrada. Cubre todo lo que hay en los paquetes con número menor; lo que
// cambie durante la copia va igual en el próximo paquete, que vuelve a aplicar esas filas con su último valor.
export async function makeBase({ db, queue, publicKeyPem, now = new Date() }) {
  const seq = readState(db).nextSeq;
  const name = itemName('base', seq);
  const temp = queue.file(`${name}.db.tmp`);
  const schema = schemaVersion(db);
  try {
    await db.backup(temp);
    await sealFile({ source: temp, file: queue.file(name), meta: meta(db, 'base', seq, now), publicKeyPem });
  } finally {
    fs.rmSync(temp, { force: true });
  }
  db.prepare('UPDATE cloud_backup_state SET next_seq = ?, base_seq = ?, base_at = ?, base_schema = ?, needs_base = 0 WHERE id = 1').run(
    seq + 1,
    seq,
    now.toISOString(),
    schema,
  );
  return name;
}
