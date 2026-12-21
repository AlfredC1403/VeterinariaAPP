import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Database from 'better-sqlite3';
import { openFile, readHeader } from './envelope.js';
import { applyPackage, tableCheck } from './changes.js';
import { removeTemp } from '../backup.js';

// Elige la copia base más nueva (o la pedida) y los paquetes que van después, de la misma computadora y la misma
// versión de la base, y revisa que no falte ninguno. Los números que usan otras copias base no son huecos.
export function restorePlan(headers, { baseSeq = null } = {}) {
  if (!headers.length) throw new Error('No hay archivos .vcr para restaurar');
  const bases = headers.filter((h) => h.header.kind === 'base').sort((a, b) => a.header.createdAt.localeCompare(b.header.createdAt));
  const base = baseSeq === null ? bases.at(-1) : bases.filter((h) => h.header.seq === baseSeq).at(-1);
  if (!base) throw new Error(baseSeq === null ? 'No hay ninguna copia base' : `No está la copia base ${baseSeq}`);
  const mine = headers.filter((h) => h.header.installId === base.header.installId);
  const bySeq = new Map();
  for (const h of mine) {
    const other = bySeq.get(h.header.seq);
    // El mismo archivo descargado dos veces se usa una vez; dos archivos distintos con el mismo número no se adivinan.
    if (other && other.header.iv !== h.header.iv) throw new Error(`Hay dos archivos distintos con el número ${h.header.seq}`);
    bySeq.set(h.header.seq, h);
  }
  const packages = [];
  for (let seq = base.header.seq + 1; seq <= Math.max(...bySeq.keys()); seq += 1) {
    const h = bySeq.get(seq);
    if (!h) {
      const later = [...bySeq.keys()].filter((n) => n > seq);
      throw new Error(`Falta el paquete ${seq} (hay ${later.length} archivos después): sin él la base quedaría incompleta`);
    }
    // Después de una actualización, los paquetes nuevos van sobre la copia base nueva.
    if (h.header.schemaVersion !== base.header.schemaVersion) break;
    if (h.header.kind === 'paquete') packages.push(h);
  }
  return { base, packages };
}

function checkIntegrity(db) {
  const result = db.pragma('integrity_check').map((row) => row.integrity_check);
  if (result.length !== 1 || result[0] !== 'ok')
    throw new Error(`La base restaurada no pasó integrity_check: ${result.slice(0, 5).join('; ')}`);
  const broken = db.pragma('foreign_key_check');
  if (broken.length) throw new Error(`La base restaurada tiene ${broken.length} referencias rotas, la primera en ${broken[0].table}`);
}

// Descifra la copia base, le aplica los paquetes en orden y compara filas y totales con los del último paquete.
// Solo deja outFile si todo coincide. Los disparadores se quitan mientras se aplican los paquetes (impiden cambiar
// ventas y movimientos ya guardados) y se vuelven a crear al final.
export async function restore({ files, privateKey, outFile, workDir, baseSeq = null }) {
  const headers = [];
  for (const file of files) headers.push({ file, header: (await readHeader(file)).header });
  const { base, packages } = restorePlan(headers, { baseSeq });
  fs.mkdirSync(workDir, { recursive: true });
  const temp = path.join(workDir, 'restaurando.db');
  const json = path.join(workDir, 'paquete.json');
  // El -journal de una restauración cortada se aplicaría a la copia recién descifrada y la dañaría.
  removeTemp(temp);
  for (const leftover of [`${temp}.tmp`, json, `${json}.tmp`]) fs.rmSync(leftover, { force: true });
  let db = null;
  let expected = null;
  try {
    await openFile({ file: base.file, outFile: temp, privateKey });
    db = new Database(temp);
    db.pragma('journal_mode = DELETE');
    db.pragma('foreign_keys = OFF');
    checkIntegrity(db);
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all();
    for (const { name } of triggers) db.exec(`DROP TRIGGER "${name}"`);
    for (const pkg of packages) {
      await openFile({ file: pkg.file, outFile: json, privateKey });
      const payload = JSON.parse(fs.readFileSync(json, 'utf8'));
      fs.rmSync(json, { force: true });
      applyPackage(db, payload);
      expected = payload.check;
    }
    const actual = tableCheck(db);
    if (expected && !isDeepStrictEqual(actual, expected)) {
      const tables = new Set([...Object.keys(expected), ...Object.keys(actual)]);
      const differ = [...tables].filter((table) => !isDeepStrictEqual(actual[table], expected[table]));
      throw new Error(`Filas o totales distintos a los del último paquete en: ${differ.join(', ')}`);
    }
    db.transaction(() => {
      for (const { sql } of triggers) db.exec(sql);
      db.prepare('DELETE FROM cloud_backup_changes').run();
      // La computadora restaurada empieza su propia numeración en otra carpeta: así nunca repite un número que ya
      // está en la nube, aunque la computadora original siga encendida.
      db.prepare(
        `UPDATE cloud_backup_state SET install_id = lower(hex(randomblob(16))), next_seq = 1, last_package_at = NULL, base_seq = NULL,
           base_at = NULL, base_schema = NULL, needs_base = 1, confirmed_name = NULL, confirmed_at = NULL WHERE id = 1`,
      ).run();
    })();
    db.pragma('foreign_keys = ON');
    checkIntegrity(db);
    db.close();
    fs.renameSync(temp, outFile);
    return { base: base.header, packages: packages.map((p) => p.header), check: actual, compared: Boolean(expected) };
  } catch (error) {
    if (db?.open) db.close();
    removeTemp(temp);
    // Un paquete que no se pudo leer queda descifrado: tiene datos del negocio.
    fs.rmSync(json, { force: true });
    throw error;
  }
}
