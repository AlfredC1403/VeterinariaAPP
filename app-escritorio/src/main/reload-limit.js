// Permite hasta `max` recargas dentro de `windowMs`. Si la pantalla se cae al cargar, evita recargarla sin fin.
export function createReloadLimit({ max, windowMs, now = () => Date.now() }) {
  let times = [];
  return function allowReload() {
    const current = now();
    times = times.filter((time) => current - time < windowMs);
    if (times.length >= max) return false;
    times.push(current);
    return true;
  };
}
