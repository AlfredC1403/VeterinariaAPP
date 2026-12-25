// Llama a start una sola vez, cuando la ventana termina de cargar (o falla), o pasado fallbackMs si no avisa.
export const AFTER_LOAD_FALLBACK_MS = 60_000;

export function afterFirstLoad(
  webContents,
  start,
  { fallbackMs = AFTER_LOAD_FALLBACK_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {},
) {
  let done = false;
  const events = ['did-finish-load', 'did-fail-load'];
  function run() {
    if (done) return;
    done = true;
    clearTimer(timer);
    for (const name of events) webContents.removeListener(name, run);
    start();
  }
  const timer = setTimer(run, fallbackMs);
  for (const name of events) webContents.once(name, run);
  return {
    cancel() {
      done = true;
      clearTimer(timer);
      for (const name of events) webContents.removeListener(name, run);
    },
  };
}
