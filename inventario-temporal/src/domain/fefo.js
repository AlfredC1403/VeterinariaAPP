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
