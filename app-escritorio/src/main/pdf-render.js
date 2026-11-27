// Conversión de la página del reporte en PDF, sin Electron para poder probarla: createWindow abre una ventana oculta y
// la devuelve con load(html), printToPDF(options) y destroy().

// Si Chromium no termina en este tiempo, la descarga se da por fallida y la ventana se cierra.
export const PDF_TIMEOUT_MS = 60_000;
// Márgenes de la hoja carta en pulgadas, como los pide printToPDF; el de abajo deja lugar al número de página.
const MARGINS = { top: 0.5, bottom: 0.6, left: 0.4, right: 0.4 };

export function createPdfRenderer({ createWindow, timeoutMs = PDF_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  return async function renderPdf(html, { landscape, footer }) {
    const win = createWindow();
    let timer;
    try {
      const work = (async () => {
        await win.load(html);
        return win.printToPDF({
          pageSize: 'Letter',
          landscape,
          printBackground: false,
          margins: MARGINS,
          displayHeaderFooter: true,
          headerTemplate: '<span></span>',
          footerTemplate: footer,
        });
      })();
      // Si ganó el tiempo límite, el fallo que llegue después al cerrar la ventana ya no importa.
      work.catch(() => {});
      const late = new Promise((_resolve, reject) => {
        timer = setTimer(() => reject(new Error(`La conversión a PDF no terminó en ${timeoutMs} ms`)), timeoutMs);
      });
      return await Promise.race([work, late]);
    } finally {
      clearTimer(timer);
      win.destroy();
    }
  };
}
