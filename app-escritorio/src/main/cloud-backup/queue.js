import fs from 'node:fs';
import path from 'node:path';

// Cola local de archivos por subir: vive en disco, así que si la computadora se apaga, al encender sigue igual.
// Cada archivo lleva un número único; una copia base y un paquete nunca comparten número.
const ITEM = /^(base|paquete)-(\d{6,})\.vcr$/;
const UPLOAD_SUFFIX = '.subida.json';
// El temporal de la copia base es una base SQLite: un corte a mitad de db.backup deja también su -journal, -wal o -shm.
const TEMP = /\.tmp(-journal|-wal|-shm)?$/;

export function itemName(kind, seq) {
  return `${kind}-${String(seq).padStart(6, '0')}.vcr`;
}

export function parseItemName(name) {
  const match = ITEM.exec(name);
  return match ? { name, kind: match[1], seq: Number(match[2]) } : null;
}

export function createQueue(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (name) => path.join(dir, name);

  return {
    dir,
    file,
    // Del más viejo al más nuevo: así se sube.
    list() {
      return fs
        .readdirSync(dir)
        .map(parseItemName)
        .filter(Boolean)
        .sort((a, b) => a.seq - b.seq)
        .map((item) => {
          const stat = fs.statSync(file(item.name));
          return { ...item, size: stat.size, createdAt: stat.mtime };
        });
    },
    // Un corte a mitad de armar un archivo deja un .tmp, y sus -journal, -wal o -shm, que ya no sirven.
    removeTemps() {
      for (const name of fs.readdirSync(dir)) if (TEMP.test(name)) fs.rmSync(file(name), { force: true });
    },
    readUpload(name) {
      try {
        return JSON.parse(fs.readFileSync(file(name + UPLOAD_SUFFIX), 'utf8'));
      } catch {
        return null;
      }
    },
    writeUpload(name, state) {
      const target = file(name + UPLOAD_SUFFIX);
      fs.writeFileSync(`${target}.tmp`, JSON.stringify(state));
      fs.renameSync(`${target}.tmp`, target);
    },
    clearUpload(name) {
      fs.rmSync(file(name + UPLOAD_SUFFIX), { force: true });
    },
    remove(name) {
      fs.rmSync(file(name), { force: true });
      fs.rmSync(file(name + UPLOAD_SUFFIX), { force: true });
    },
    // Una copia base nueva ya trae todo lo anterior: lo que sigue en la cola con un número menor sobra.
    discardBefore(seq) {
      const discarded = this.list().filter((item) => item.seq < seq);
      for (const item of discarded) this.remove(item.name);
      return discarded.length;
    },
  };
}
