// Cuenta los recursos pendientes del proceso por tipo, por ejemplo "FSReqPromise x4, Timeout x2".
export function activeResources(list = process.getActiveResourcesInfo()) {
  const counts = new Map();
  for (const name of list) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => `${name} x${count}`).join(', ') || 'ninguno';
}
