// Descarga de un reporte en PDF o Excel (plan, Fase 9), sin Electron para poder probarla. files trae lo que pone Electron:
// chooseSavePath abre el diálogo de Windows para guardar y devuelve la ruta, o null si se canceló; renderPdf convierte la
// página en PDF. writeFile, si viene, reemplaza a fs.promises.writeFile en las pruebas.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';
import { buildReport, reportRequest } from './reports.js';
import { getBranchSettings } from './settings.js';
import { REPORT_FORMATS, pdfFooter, pdfLandscape, reportFileName, reportHtml, reportWorkbook } from './report-files.js';
import { reportOf } from '../renderer/js/shared/reports.js';

export const FORMAT_MISSING = 'Elegir si el reporte se descarga en PDF o en Excel.';
export const DOWNLOAD_RUNNING = 'Ya hay un reporte guardándose. Esperar a que termine y volver a descargar.';
export const SAVE_MESSAGES = {
  busy: 'No se pudo guardar el archivo: está abierto en otro programa o la carpeta no permite guardar. Cerrar el archivo, por ejemplo en Excel, o elegir otra carpeta, y volver a descargar.',
  missing: 'No se pudo guardar el archivo porque la carpeta ya no existe. Volver a descargar y elegir otra carpeta.',
  full: 'No se pudo guardar el archivo porque el disco está lleno. Liberar espacio o elegir otra carpeta, y volver a descargar.',
  other: 'No se pudo guardar el archivo. Volver a descargar y elegir otra carpeta; si se repite, avisar al administrador.',
};
const SAVE_CODES = { EBUSY: 'busy', EPERM: 'busy', EACCES: 'busy', EROFS: 'busy', ENOENT: 'missing', ENOTDIR: 'missing', ENOSPC: 'full' };

// En Linux el diálogo no agrega la extensión si no se escribió: el archivo tiene que terminar en .pdf o .xlsx. Si ya
// existía "x.pdf" y se escribió "x", se reemplaza sin preguntar; en Windows, donde corre la app, el diálogo pone la
// extensión y pregunta antes de reemplazar.
export function withExtension(filePath, format) {
  const extension = `.${REPORT_FORMATS[format].extension}`;
  return path.extname(filePath).toLowerCase() === extension ? filePath : `${filePath}${extension}`;
}

export const saveMessage = (error) => SAVE_MESSAGES[SAVE_CODES[error?.code] ?? 'other'];

// Escribe en un archivo aparte de la misma carpeta y lo cambia de nombre al terminar: si la escritura se corta, el archivo
// que ya existía con ese nombre queda como estaba y no queda uno a medias.
async function writeWhole(target, content, writeFile) {
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomUUID()}.tmp`);
  try {
    await writeFile(temp, content);
    await fs.promises.rename(temp, target);
  } catch (error) {
    await fs.promises.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

// state.running evita dos descargas a la vez aunque se salga y se vuelva a la pantalla con el diálogo abierto (RD-30).
export async function downloadReport(db, args, { files, logError, recheck, now, state }) {
  const format = typeof args?.format === 'string' && Object.hasOwn(REPORT_FORMATS, args.format) ? args.format : null;
  if (!format) throw new UserError(FORMAT_MISSING);
  // Un solo instante para el periodo, las cifras, el nombre del archivo y la hora de Generado el: el reporte se calcula
  // al pedirlo, antes del diálogo, para que sus cifras sean las de esa hora.
  const at = now();
  const { key, period } = reportRequest(args, at);
  if (state.running) throw new UserError(DOWNLOAD_RUNNING);
  state.running = true;
  try {
    const report = buildReport(db, key, period, at);
    const chosen = await files.chooseSavePath({ defaultName: reportFileName(reportOf(key).title, period, at, format), format });
    if (!chosen) return { saved: false };
    // Mientras el diálogo estuvo abierto la sesión pudo cerrarse o perder el permiso.
    const current = recheck();
    const meta = { branchName: getBranchSettings(db).branchName, userName: current.fullName, generatedAt: at };
    const content =
      format === 'pdf'
        ? await files.renderPdf(reportHtml(report, meta), { landscape: pdfLandscape(report), footer: pdfFooter(report) })
        : reportWorkbook(report, meta);
    const target = withExtension(chosen, format);
    try {
      await writeWhole(target, content, files.writeFile ?? fs.promises.writeFile);
    } catch (error) {
      logError({ source: 'main', screen: `#/reportes/${key}`, userId: current.id, error });
      throw new UserError(saveMessage(error));
    }
    return { saved: true, fileName: path.basename(target) };
  } finally {
    state.running = false;
  }
}
