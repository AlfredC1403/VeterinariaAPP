// Descarga de un reporte en PDF o Excel (plan, Fase 9), sin Electron para poder probarla. files trae lo que pone Electron:
// chooseSavePath abre el diálogo de Windows para guardar y devuelve la ruta, o null si se canceló; renderPdf convierte la
// página en PDF. writeFile guarda el archivo.
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';
import { buildReport, reportRequest } from './reports.js';
import { getBranchSettings } from './settings.js';
import { REPORT_FORMATS, pdfFooter, pdfLandscape, reportFileName, reportHtml, reportWorkbook } from './report-files.js';
import { reportOf } from '../renderer/js/shared/reports.js';

export const FORMAT_MISSING = 'Elegir si el reporte se descarga en PDF o en Excel.';
export const SAVE_MESSAGES = {
  busy: 'No se pudo guardar el archivo: está abierto en otro programa o la carpeta no permite guardar. Cerrar el archivo, por ejemplo en Excel, o elegir otra carpeta, y volver a descargar.',
  missing: 'No se pudo guardar el archivo porque la carpeta ya no existe. Volver a descargar y elegir otra carpeta.',
  full: 'No se pudo guardar el archivo porque el disco está lleno. Liberar espacio o elegir otra carpeta, y volver a descargar.',
  other: 'No se pudo guardar el archivo. Volver a descargar y elegir otra carpeta; si se repite, avisar al administrador.',
};
const SAVE_CODES = { EBUSY: 'busy', EPERM: 'busy', EACCES: 'busy', EROFS: 'busy', ENOENT: 'missing', ENOTDIR: 'missing', ENOSPC: 'full' };

// En Linux el diálogo no agrega la extensión si no se escribió: el archivo tiene que terminar en .pdf o .xlsx.
export function withExtension(filePath, format) {
  const extension = `.${REPORT_FORMATS[format].extension}`;
  return path.extname(filePath).toLowerCase() === extension ? filePath : `${filePath}${extension}`;
}

export const saveMessage = (error) => SAVE_MESSAGES[SAVE_CODES[error?.code] ?? 'other'];

export async function downloadReport(db, args, { files, logError, recheck, now }) {
  const format = typeof args?.format === 'string' && Object.hasOwn(REPORT_FORMATS, args.format) ? args.format : null;
  if (!format) throw new UserError(FORMAT_MISSING);
  const { key, period } = reportRequest(args, now());
  const chosen = await files.chooseSavePath({
    defaultName: reportFileName(reportOf(key).title, period, now(), format),
    format,
  });
  if (!chosen) return { saved: false };
  // Mientras el diálogo estuvo abierto la sesión pudo cerrarse o perder el permiso.
  const current = recheck();
  const generatedAt = now();
  const report = buildReport(db, key, period, generatedAt);
  const meta = { branchName: getBranchSettings(db).branchName, userName: current.fullName, generatedAt };
  const content =
    format === 'pdf'
      ? await files.renderPdf(reportHtml(report, meta), { landscape: pdfLandscape(report), footer: pdfFooter(report) })
      : reportWorkbook(report, meta);
  const target = withExtension(chosen, format);
  try {
    await (files.writeFile ?? fs.promises.writeFile)(target, content);
  } catch (error) {
    logError({ source: 'main', screen: `#/reportes/${key}`, userId: current.id, error });
    throw new UserError(saveMessage(error));
  }
  return { saved: true, fileName: path.basename(target) };
}
