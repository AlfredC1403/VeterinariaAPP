// Archivos de la carpeta de una sucursal, por número. Acepta el sufijo que se agrega cuando un nombre ya existía.
const REMOTE = /^(base|paquete)-(\d{6,})(?:-[0-9a-f]{6})?\.vcr$/;

export function parseRemoteName(name) {
  const match = REMOTE.exec(name);
  return match ? { kind: match[1], seq: Number(match[2]) } : null;
}

// Qué mandar a la papelera: siempre quedan las dos copias base más nuevas y todo lo que va después de la más vieja
// de las dos. Con menos de tres copias base no se toca nada. Nada se borra del todo: va a la papelera de la nube.
export function planCleanup(files) {
  const parsed = files.map((file) => ({ file, ...parseRemoteName(file.name) })).filter((f) => f.kind);
  const bases = parsed.filter((f) => f.kind === 'base' && Number(f.file.size) > 0 && f.file.md5Checksum).sort((a, b) => a.seq - b.seq);
  if (bases.length < 3) return [];
  const keepFrom = bases.at(-2).seq;
  return parsed.filter((f) => f.seq < keepFrom).map((f) => f.file);
}
