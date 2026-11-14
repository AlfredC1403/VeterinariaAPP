// Reparte una salida entre lotes: primero el que vence antes (FEFO), los lotes
// sin vencimiento al final, y a igual fecha el más antiguo.

export function sortForOutput(batches) {
  return [...batches].sort((a, b) => {
    if (a.expiresOn !== b.expiresOn) {
      if (!a.expiresOn) return 1;
      if (!b.expiresOn) return -1;
      return a.expiresOn < b.expiresOn ? -1 : 1;
    }
    return String(a.createdAt) < String(b.createdAt) ? -1 : 1;
  });
}

export function allocateOutput(batches, quantity) {
  const available = batches.reduce((sum, b) => sum + Math.max(b.stock, 0), 0);
  if (quantity > available) return { ok: false, available };
  const allocations = [];
  let remaining = quantity;
  for (const batch of sortForOutput(batches)) {
    if (remaining === 0) break;
    if (batch.stock <= 0) continue;
    const take = Math.min(batch.stock, remaining);
    allocations.push({ batchId: batch.id, quantity: take, expiresOn: batch.expiresOn });
    remaining -= take;
  }
  return { ok: true, allocations };
}

// Una salida corregida vuelve a tomar de los lotes de la original, hasta lo que sacó de cada uno;
// solo lo que pasa de la cantidad original se reparte por vencimiento. `previous` viene en positivo.
export function allocateCorrectedOutput(batches, previous, quantity) {
  const before = new Map(previous.map((p) => [p.batchId, p.quantity]));
  const left = batches.map((b) => ({ ...b }));
  const taken = new Map();
  let remaining = quantity;
  for (const batch of sortForOutput(left.filter((b) => before.has(b.id)))) {
    if (remaining === 0) break;
    const take = Math.min(before.get(batch.id), Math.max(batch.stock, 0), remaining);
    if (take <= 0) continue;
    taken.set(batch.id, take);
    batch.stock -= take;
    remaining -= take;
  }
  const rest = allocateOutput(left, remaining);
  const reused = quantity - remaining;
  if (!rest.ok) return { ok: false, available: rest.available + reused };
  for (const a of rest.allocations) taken.set(a.batchId, (taken.get(a.batchId) ?? 0) + a.quantity);
  return {
    ok: true,
    allocations: sortForOutput(left.filter((b) => taken.has(b.id))).map((b) => ({
      batchId: b.id,
      quantity: taken.get(b.id),
      expiresOn: b.expiresOn,
    })),
  };
}
