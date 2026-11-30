import { parseRemoteName } from '../../src/main/cloud-backup/cleanup.js';

const DAY = 86_400_000;

function missing(seqs, from, until) {
  const gaps = [];
  for (let seq = from; seq < until; seq += 1) if (!seqs.has(seq)) gaps.push(seq);
  return gaps;
}

// Estado de la carpeta de una sucursal: último archivo subido, última copia base y números que faltan después de
// ella (sin ellos no se puede restaurar hasta el final). previousGaps son los que faltan entre la copia base anterior y
// la última: sin ellos la anterior no sirve de repuesto. Marca la sucursal si lleva más de staleDays sin subir.
export function reviewBranch(files, now = new Date(), { staleDays = 2 } = {}) {
  const parsed = files
    .map((file) => ({ ...file, ...parseRemoteName(file.name) }))
    .filter((file) => file.kind)
    .sort((a, b) => a.seq - b.seq);
  const byTime = [...parsed].sort((a, b) => a.createdTime.localeCompare(b.createdTime));
  const bases = parsed.filter((file) => file.kind === 'base');
  const lastBase = bases.at(-1) ?? null;
  const previousBase = bases.at(-2) ?? null;
  const lastUpload = byTime.at(-1) ?? null;
  const seqs = new Set(parsed.map((file) => file.seq));
  const gaps = lastBase ? missing(seqs, lastBase.seq + 1, parsed.at(-1).seq) : [];
  const previousGaps = previousBase ? missing(seqs, previousBase.seq + 1, lastBase.seq) : [];
  const stale = !lastUpload || now.getTime() - new Date(lastUpload.createdTime).getTime() > staleDays * DAY;
  return { lastUpload, lastBase, previousBase, gaps, previousGaps, stale, count: parsed.length };
}

// 34, 35, 36 y 40 se muestran como "34 a 36, 40".
export function seqRanges(seqs) {
  const ranges = [];
  for (const seq of seqs) {
    const last = ranges.at(-1);
    if (last && seq === last[1] + 1) last[1] = seq;
    else ranges.push([seq, seq]);
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : to === from + 1 ? `${from}, ${to}` : `${from} a ${to}`)).join(', ');
}

export function reviewLine(name, review) {
  const parts = [review.stale ? `REVISAR ${name}` : name];
  parts.push(review.lastUpload ? `último archivo ${review.lastUpload.name} del ${review.lastUpload.createdTime}` : 'nunca subió nada');
  parts.push(review.lastBase ? `última copia base ${review.lastBase.name} del ${review.lastBase.createdTime}` : 'sin copia base');
  if (review.previousGaps.length) {
    parts.push(`la copia base anterior ${review.previousBase.name} no se restaura entera: faltan ${seqRanges(review.previousGaps)}`);
  }
  if (review.gaps.length) parts.push(`faltan ${seqRanges(review.gaps)}`);
  return parts.join(' | ');
}
