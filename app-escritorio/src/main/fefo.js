// Reparte una salida entre lotes, portado de la web temporal (inventario-temporal/src/domain/fefo.js):
// primero el que vence antes (FEFO), los lotes sin vencimiento al final, y a igual fecha el más antiguo.
// lots: [{ id, expiresOn, stock }], con la existencia en milésimas.

export function sortForOutput(lots) {
  return [...lots].sort((a, b) => {
    if (a.expiresOn !== b.expiresOn) {
      if (!a.expiresOn) return 1;
      if (!b.expiresOn) return -1;
      return a.expiresOn < b.expiresOn ? -1 : 1;
    }
    return a.id - b.id;
  });
}

// { ok: true, allocations: [{ lotId, quantity, expiresOn }] }, o { ok: false, available } si no alcanza.
export function allocateOutput(lots, quantity) {
  const available = lots.reduce((sum, lot) => sum + Math.max(lot.stock, 0), 0);
  if (quantity > available) return { ok: false, available };
  const allocations = [];
  let remaining = quantity;
  for (const lot of sortForOutput(lots)) {
    if (remaining === 0) break;
    if (lot.stock <= 0) continue;
    const take = Math.min(lot.stock, remaining);
    allocations.push({ lotId: lot.id, quantity: take, expiresOn: lot.expiresOn });
    remaining -= take;
  }
  return { ok: true, allocations };
}
