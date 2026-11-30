// Archivos de la carpeta de una sucursal, por número. Acepta el sufijo que se agrega cuando un nombre ya existía.
const REMOTE = /^(base|paquete)-(\d{6,})(?:-[0-9a-f]{6})?\.vcr$/;

export function parseRemoteName(name) {
  const match = REMOTE.exec(name);
  return match ? { kind: match[1], seq: Number(match[2]) } : null;
}

// Copias base que se pueden restaurar enteras: subidas completas y sin números que falten desde ella hasta el último
// archivo, como pide restore.js. Una cola descartada después de mucho tiempo sin internet deja un hueco así.
export function restorableBases(parsed) {
  const complete = (f) => f.kind !== 'base' || (Number(f.file.size) > 0 && f.file.md5Checksum);
  const present = parsed.filter(complete);
  const seqs = new Set(present.map((f) => f.seq));
  const last = Math.max(...seqs);
  return present
    .filter((f) => f.kind === 'base')
    .sort((a, b) => a.seq - b.seq)
    .filter((base) => {
      for (let seq = base.seq + 1; seq <= last; seq += 1) if (!seqs.has(seq)) return false;
      return true;
    });
}

// Qué mandar a la papelera: lo anterior a la penúltima copia base restaurable, así siempre quedan dos que se restauran
// enteras con sus paquetes. Con menos de dos no se toca nada. Nada se borra del todo: va a la papelera de la nube.
export function planCleanup(files) {
  const parsed = files.map((file) => ({ file, ...parseRemoteName(file.name) })).filter((f) => f.kind);
  const bases = restorableBases(parsed);
  if (bases.length < 2) return [];
  const keepFrom = bases.at(-2).seq;
  return parsed.filter((f) => f.seq < keepFrom).map((f) => f.file);
}
