import { parseRemoteName } from '../../src/main/cloud-backup/cleanup.js';

const DAY = 86_400_000;

// Estado de la carpeta de una sucursal: último archivo subido, última copia base y números que faltan después de
// ella (sin ellos no se puede restaurar hasta el final). Marca la sucursal si lleva más de staleDays sin subir.
export function reviewBranch(files, now = new Date(), { staleDays = 2 } = {}) {
  const parsed = files
    .map((file) => ({ ...file, ...parseRemoteName(file.name) }))
    .filter((file) => file.kind)
    .sort((a, b) => a.seq - b.seq);
  const byTime = [...parsed].sort((a, b) => a.createdTime.localeCompare(b.createdTime));
  const lastBase = parsed.filter((file) => file.kind === 'base').at(-1) ?? null;
  const lastUpload = byTime.at(-1) ?? null;
  const seqs = new Set(parsed.map((file) => file.seq));
  const gaps = [];
  if (lastBase) for (let seq = lastBase.seq + 1; seq < parsed.at(-1).seq; seq += 1) if (!seqs.has(seq)) gaps.push(seq);
  const stale = !lastUpload || now.getTime() - new Date(lastUpload.createdTime).getTime() > staleDays * DAY;
  return { lastUpload, lastBase, gaps, stale, count: parsed.length };
}

export function reviewLine(name, review) {
  const parts = [review.stale ? `REVISAR ${name}` : name];
  parts.push(review.lastUpload ? `último archivo ${review.lastUpload.name} del ${review.lastUpload.createdTime}` : 'nunca subió nada');
  parts.push(review.lastBase ? `última copia base ${review.lastBase.name} del ${review.lastBase.createdTime}` : 'sin copia base');
  if (review.gaps.length) parts.push(`faltan ${review.gaps.join(', ')}`);
  return parts.join(' | ');
}
