import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planCleanup } from '../../src/main/cloud-backup/cleanup.js';
import { reviewBranch, reviewLine, seqRanges } from '../../herramientas/respaldo/revision.js';

const file = (name, createdTime = '2026-11-01T10:00:00Z') => ({ id: name, name, createdTime, size: '10', md5Checksum: 'x' });
const names = (files) => files.map((f) => f.name).sort();
const seqs = (from, to, kind = 'paquete') =>
  Array.from({ length: to - from + 1 }, (_, i) => file(`${kind}-${String(from + i).padStart(6, '0')}.vcr`));

test('la limpieza no cuenta una copia base con huecos después: quedan dos que se restauran enteras', () => {
  // Cola descartada tras mucho tiempo sin internet: 34 a 80 nunca subieron, la base 31 ya no se restaura entera.
  const files = [...seqs(1, 1, 'base'), ...seqs(2, 30), ...seqs(31, 31, 'base'), ...seqs(32, 33), ...seqs(81, 81, 'base'), ...seqs(82, 85)];
  assert.deepEqual(planCleanup(files), []);
  const later = [...files, ...seqs(86, 86, 'base'), ...seqs(87, 87)];
  // Restaurables hasta el final: 81 y 86. Va a la papelera todo lo anterior a 81, también las bases 1 y 31.
  const trashed = planCleanup(later);
  assert.deepEqual(names(trashed), names([...seqs(1, 1, 'base'), ...seqs(2, 30), ...seqs(31, 31, 'base'), ...seqs(32, 33)]));
});

test('con todas restaurables quedan las dos últimas; una copia base subida a medias no cuenta', () => {
  const all = [...seqs(1, 1, 'base'), ...seqs(2, 2), ...seqs(3, 3, 'base'), ...seqs(4, 4), ...seqs(5, 5, 'base')];
  assert.deepEqual(names(planCleanup(all.slice(0, 3))), []);
  assert.deepEqual(names(planCleanup(all)), ['base-000001.vcr', 'paquete-000002.vcr']);
  const half = [...seqs(1, 1, 'base'), ...seqs(2, 2, 'base'), { ...file('base-000003.vcr'), md5Checksum: undefined }, ...seqs(4, 4)];
  assert.deepEqual(planCleanup(half), []);
});

test('la revisión dice cuándo la copia base anterior no se restaura entera', () => {
  const files = [...seqs(1, 1, 'base'), ...seqs(2, 3), file('base-000010.vcr', '2026-11-02T10:00:00Z'), ...seqs(11, 11)];
  const review = reviewBranch(files, new Date('2026-11-02T12:00:00Z'));
  assert.deepEqual(review.previousGaps, [4, 5, 6, 7, 8, 9]);
  assert.deepEqual(review.gaps, []);
  assert.match(reviewLine('Principal', review), / \| la copia base anterior base-000001\.vcr no se restaura entera: faltan 4 a 9$/);
  assert.equal(seqRanges([3, 5, 6, 8, 9, 10, 12]), '3, 5, 6, 8 a 10, 12');
});
