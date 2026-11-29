import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Database from 'better-sqlite3';
import { openFile, readHeader } from './envelope.js';
import { applyPackage, tableCheck } from './changes.js';

// Elige la copia base más nueva (o la pedida) y los paquetes que van después, y revisa que no falte ninguno.
// Los números que usan otras copias base no son huecos.
export function restorePlan(headers, { baseSeq = null } = {}) {
  const installs = new Set(headers.map((h) => h.header.installId));
  if (installs.size !== 1) throw new Error(`Los archivos son de ${installs.size} computadoras distintas: restaurar una sucursal a la vez`);
  const bases = headers.filter((h) => h.header.kind === 'base').sort((a, b) => a.header.seq - b.header.seq);
  const base = baseSeq === null ? bases.at(-1) : bases.find((h) => h.header.seq === baseSeq);
  if (!base) throw new Error(baseSeq === null ? 'No hay ninguna copia base' : `No está la copia base ${baseSeq}`);
  const packages = headers
    .filter((h) => h.header.kind === 'paquete' && h.header.seq > base.header.seq)
    .sort((a, b) => a.header.seq - b.header.seq);
  const used = new Set(headers.map((h) => h.header.seq));
  const last = packages.at(-1)?.header.seq ?? base.header.seq;
  const missing = [];
  for (let seq = base.header.seq + 1; seq < last; seq += 1) if (!used.has(seq)) missing.push(seq);
  if (missing.length) throw new Error(`Faltan los paquetes ${missing.join(', ')}: sin ellos la base quedaría incompleta`);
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
  fs.rmSync(temp, { force: true });
  await openFile({ file: base.file, outFile: temp, privateKey });
  const db = new Database(temp);
  let expected = null;
  try {
    db.pragma('journal_mode = DELETE');
    db.pragma('foreign_keys = OFF');
    checkIntegrity(db);
    const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all();
    for (const { name } of triggers) db.exec(`DROP TRIGGER "${name}"`);
    const json = path.join(workDir, 'paquete.json');
    for (const pkg of packages) {
      await openFile({ file: pkg.file, outFile: json, privateKey });
      const payload = JSON.parse(fs.readFileSync(json, 'utf8'));
      fs.rmSync(json, { force: true });
      applyPackage(db, payload);
      expected = payload.check;
    }
    const actual = tableCheck(db);
    if (expected && !isDeepStrictEqual(actual, expected)) {
      const differ = Object.keys(expected).filter((table) => !isDeepStrictEqual(actual[table], expected[table]));
      throw new Error(`Filas o totales distintos a los del último paquete en: ${differ.join(', ')}`);
    }
    db.transaction(() => {
      for (const { sql } of triggers) db.exec(sql);
      db.prepare('DELETE FROM cloud_backup_changes').run();
      const lastSeq = Math.max(...headers.map((h) => h.header.seq));
      db.prepare('UPDATE cloud_backup_state SET next_seq = ?, needs_base = 1, confirmed_name = NULL, confirmed_at = NULL WHERE id = 1').run(
        lastSeq + 1,
      );
    })();
    db.pragma('foreign_keys = ON');
    checkIntegrity(db);
    db.close();
    fs.renameSync(temp, outFile);
    return { base: base.header, packages: packages.map((p) => p.header), check: actual };
  } catch (error) {
    if (db.open) db.close();
    fs.rmSync(temp, { force: true });
    throw error;
  }
}
