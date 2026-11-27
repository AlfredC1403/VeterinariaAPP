import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { day, ok, range, seeded, shop } from './fixtures/report-shop.js';
import { LOGIN_REQUIRED, MUST_CHANGE } from '../../src/main/auth/sessions.js';
import { buildReport, reportRequest } from '../../src/main/reports.js';
import { reportHtml, reportWorkbook, sheetColumns } from '../../src/main/report-files.js';
import { DOWNLOAD_RUNNING, FORMAT_MISSING, SAVE_MESSAGES } from '../../src/main/report-download.js';
import { NUMERIC_TYPES, RANGE_ORDER, REPORT_MISSING, REPORTS, formatCell } from '../../src/renderer/js/shared/reports.js';
import { readXlsx } from '../xlsx-reader.js';

const PERIOD = range('2026-11-15', '2026-11-16');
const unescape = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetcastro-reporte-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Diálogo y PDF simulados: chooseSavePath devuelve la ruta que la prueba deje en next.path, o null si next.path es null.
function fakeFiles() {
  const files = {
    next: { path: null },
    dialogs: [],
    pdfs: [],
    async chooseSavePath(options) {
      files.dialogs.push(options);
      await files.next.during?.();
      return files.next.path;
    },
    async renderPdf(html, options) {
      files.pdfs.push({ html, options });
      return Buffer.from(`%PDF-1.4 prueba\n${html}`);
    },
  };
  return files;
}

// Cada tabla del HTML del PDF: el título y, por fila, el texto principal y los de debajo de cada celda.
function htmlSections(html) {
  return html
    .split('<section>')
    .slice(1)
    .map((part) => {
      const title = unescape(/<h2>(.*?)<\/h2>/.exec(part)[1]);
      const rowsOf = (body) =>
        [...(body ?? '').matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((tr) =>
          [...tr[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map((cell) => {
            const [main, ...notes] = cell[1].split('<span class="note">');
            return [unescape(main), ...notes.map((n) => unescape(n.replace('</span>', '')))];
          }),
        );
      return {
        title,
        head: rowsOf(/<thead>(.*?)<\/thead>/.exec(part)?.[1]),
        body: rowsOf(/<tbody>(.*?)<\/tbody>/.exec(part)?.[1]),
        foot: rowsOf(/<tfoot>(.*?)<\/tfoot>/.exec(part)?.[1]),
        empty: /<p class="empty">(.*?)<\/p>/.exec(part)?.[1],
      };
    });
}

// Lo que debe decir cada celda en el PDF: el mismo texto de la pantalla y los datos de debajo con su nombre.
const expectedPdfCell = (column, row) => [
  formatCell(column, row),
  ...(column.notes ?? [])
    .map((n) => [n, formatCell(n, row)])
    .filter(([, text]) => text !== '')
    .map(([n, text]) => (n.label ? `${n.label}: ${text}` : text)),
];

// Lo que debe tener cada celda de Excel: los montos en lempiras y las cantidades en su unidad, como números exactos. El
// monto de una fila anulada que no cuenta va en la columna Anulado.
function expectedSheetValue(column, row) {
  if (column.onlyVoided !== undefined && column.onlyVoided !== Boolean(row.voided)) return null;
  const value = row[column.key];
  if (value === null || value === undefined || value === '') return column.empty ?? null;
  if (column.type === 'quantity') return value / 1000;
  if (column.type === 'count') return value;
  if (NUMERIC_TYPES.has(column.type)) return value / 100;
  return formatCell(column, row);
}

test('el PDF y el Excel de los 11 reportes tienen las mismas cifras que el reporte, con todas las filas y totales', async (t) => {
  const c = await seeded(t);
  const at = c.clock.now();
  const meta = { branchName: 'Principal', userName: 'Cajero', generatedAt: at };
  let rowsChecked = 0;
  for (const def of REPORTS) {
    const { key, period } = reportRequest({ key: def.key, period: PERIOD }, at);
    const report = buildReport(c.db, key, period, at);
    // La pantalla recibe las mismas filas, de a una página.
    const screen = c.report(key, def.periodic ? PERIOD : null, Object.fromEntries(report.sections.map((s) => [s.key, { pageSize: 50 }])));
    assert.deepEqual(screen.summary, report.summary, key);

    const html = reportHtml(report, meta);
    const pdf = htmlSections(html);
    assert.equal(pdf[0].title, 'Resumen');
    assert.deepEqual(
      pdf[0].body.map((r) => r.map((cell) => cell[0])),
      report.summary.map((item) => [item.label, formatCell({ key: 'value', type: item.type, empty: item.empty }, item)]),
      key,
    );

    const book = readXlsx(reportWorkbook(report, meta));
    assert.equal(book.sheets.length, report.sections.length + 1, key);
    const summaryRows = book.sheets[0].rows.slice(6);
    report.summary.forEach((item, i) => {
      const cell = summaryRows[i][1];
      const expected =
        item.value === null || item.type === 'text'
          ? formatCell({ key: 'value', type: item.type, empty: item.empty }, item)
          : expectedSheetValue({ key: 'value', type: item.type }, item);
      assert.deepEqual([summaryRows[i][0], cell], [item.label, expected], `${key} resumen ${item.label}`);
    });

    report.sections.forEach((s, i) => {
      const where = `${key} ${s.key}`;
      const screenSection = screen.sections[i];
      assert.deepEqual(screenSection.rows, s.rows.slice(0, 50), where);
      assert.deepEqual(screenSection.totals, s.totals, where);

      const table = pdf[i + 1];
      assert.equal(table.title, s.title, where);
      if (!s.rows.length) {
        assert.equal(unescape(table.empty), s.empty, where);
      } else {
        assert.deepEqual(
          table.head[0].map((cell) => cell[0]),
          s.columns.map((col) => col.label),
          where,
        );
        assert.equal(table.body.length, s.rows.length, where);
        s.rows.forEach((row, r) =>
          assert.deepEqual(
            table.body[r],
            s.columns.map((col) => expectedPdfCell(col, row)),
            `${where} fila ${r + 1}`,
          ),
        );
        if (s.totals) {
          assert.deepEqual(
            table.foot[0].map((cell) => cell[0]),
            s.columns.map((col, n) =>
              n === 0 ? s.totals.label : Object.hasOwn(s.totals.values, col.key) ? formatCell(col, s.totals.values) : '',
            ),
            where,
          );
        }
      }

      const sheet = book.sheets[i + 1];
      const columns = sheetColumns(s);
      const data = sheet.rows.slice(sheet.freezeRows);
      // Cada hoja dice la sucursal, el periodo y quién la generó.
      assert.deepEqual(
        sheet.rows.slice(1, 4).map((r) => r[0]),
        book.sheets[0].rows.slice(1, 4).map((r) => r[0]),
        where,
      );
      assert.deepEqual(
        sheet.rows[sheet.freezeRows - 1],
        columns.map((col) => col.header),
        where,
      );
      if (!s.rows.length) {
        assert.deepEqual(data, [[s.empty]], where);
        return;
      }
      s.rows.forEach((row, r) => {
        const expected = columns.map((col) => expectedSheetValue(col, row));
        const actual = columns.map((_col, n) => data[r][n] ?? null);
        assert.deepEqual(actual, expected, `${where} fila ${r + 1}`);
        rowsChecked += 1;
      });
      if (s.totals) {
        const totals = data[s.rows.length];
        const expected = columns.map((col, n) =>
          n === 0 || col.onlyVoided
            ? n === 0
              ? s.totals.label
              : null
            : Object.hasOwn(s.totals.values, col.key)
              ? expectedSheetValue(col, s.totals.values)
              : null,
        );
        assert.deepEqual(
          columns.map((_col, n) => totals[n] ?? null),
          expected,
          `${where} total`,
        );
        assert.ok(sheet.bold[sheet.freezeRows + s.rows.length][0], `${where} total en negrita`);
        // SUMA de cada columna con total da el total, aunque haya filas anuladas (sus montos van en Anulado).
        columns.forEach((col, n) => {
          if (typeof totals[n] !== 'number') return;
          const scale = col.type === 'quantity' ? 1000 : col.type === 'count' ? 1 : 100;
          const summed = data.slice(0, s.rows.length).reduce((t, r) => t + Math.round((r[n] ?? 0) * scale), 0);
          assert.equal(summed, Math.round(totals[n] * scale), `${where} SUMA de ${col.header}`);
          assert.ok(sheet.bold[sheet.freezeRows + s.rows.length][n], `${where} total de ${col.header} en negrita`);
        });
      }
      assert.equal(data.length, s.rows.length + (s.totals ? 1 : 0), where);
    });
  }
  // Las anulaciones se ven en los archivos (RD-27).
  const sales = buildReport(c.db, 'ventas', reportRequest({ key: 'ventas', period: PERIOD }, at).period, at);
  const voided = readXlsx(reportWorkbook(sales, meta)).sheets.find((s) => s.name === 'Ventas anuladas');
  assert.deepEqual(
    voided.rows.slice(voided.freezeRows).map((r) => [r[0], r[3], r[6]]),
    [
      ['P-000003', 37, 'Se arrepintió'],
      ['P-000004', 291.5, 'Cobro repetido'],
      ['Total anulado', 328.5, undefined],
    ],
  );
  // Lo anulado que no cuenta va en Anulado: salidas, descuentos y ajustes del fixture.
  const withdrawals = readXlsx(
    reportWorkbook(buildReport(c.db, 'salidas-de-caja', reportRequest({ key: 'salidas-de-caja', period: PERIOD }, at).period, at), meta),
  ).sheets[1];
  const header = withdrawals.rows[withdrawals.freezeRows - 1];
  assert.deepEqual(header.slice(4), ['Monto', 'Anulado', 'Estado']);
  assert.deepEqual(
    withdrawals.rows.slice(withdrawals.freezeRows).map((r) => [r[4] ?? null, r[5] ?? null]),
    [
      [20, null],
      [null, 5],
      [20, null],
    ],
  );
  assert.ok(rowsChecked > 30, `filas revisadas: ${rowsChecked}`);
});

test('la descarga pide dónde guardar, guarda el archivo con todas las filas y dice cómo se llama', async (t) => {
  const files = fakeFiles();
  const c = await seeded(t, { reportFiles: files });
  const dir = tempDir(t);
  const user = c.sessions.status().user;

  // Excel: en Linux el diálogo devuelve el nombre sin extensión si no se escribió.
  files.next.path = path.join(dir, 'ventas');
  assert.deepEqual(ok(await c.call('reports.download', { key: 'ventas', format: 'xlsx', period: PERIOD })), {
    saved: true,
    fileName: 'ventas.xlsx',
  });
  assert.deepEqual(files.dialogs.at(-1), { defaultName: 'Reporte Ventas 2026-11-15 a 2026-11-16.xlsx', format: 'xlsx' });
  const book = readXlsx(fs.readFileSync(path.join(dir, 'ventas.xlsx')));
  assert.deepEqual(book.sheets[0].rows.slice(0, 4), [
    ['Reporte Ventas'],
    ['Sucursal: Principal'],
    ['Periodo: 2026-11-15 a 2026-11-16'],
    [`Generado el 2026-11-17 00:05 por ${user.fullName}`],
  ]);
  assert.ok(book.sheets[0].rows.some((r) => r[0] === 'Total vendido' && r[1] === 781.25));

  // PDF de un reporte ancho: va horizontal; el de por mes nombra el mes entero.
  files.next.path = path.join(dir, 'cxc.pdf');
  ok(await c.call('reports.download', { key: 'cuentas-por-cobrar', format: 'pdf', period: { mode: 'month', month: '2026-11' } }));
  assert.equal(files.dialogs.at(-1).defaultName, 'Reporte Cuentas por cobrar 2026-11-01 a 2026-11-30.pdf');
  assert.equal(files.pdfs.at(-1).options.landscape, true);
  assert.match(files.pdfs.at(-1).options.footer, /Reporte Cuentas por cobrar/);
  const written = fs.readFileSync(path.join(dir, 'cxc.pdf'), 'utf8');
  assert.ok(written.startsWith('%PDF-'));
  assert.match(written, /Periodo: noviembre de 2026 \(2026-11-01 a 2026-11-30\)/);
  assert.match(written, /Juan Pérez/);

  // Un reporte sin periodo no lo pide y nombra el día.
  files.next.path = path.join(dir, 'inventario.pdf');
  ok(await c.call('reports.download', { key: 'inventario', format: 'pdf', period: { mode: 'nada' } }));
  assert.equal(files.dialogs.at(-1).defaultName, 'Reporte Inventario 2026-11-17.pdf');
  assert.equal(files.pdfs.at(-1).options.landscape, false);
  assert.match(files.pdfs.at(-1).html, /Al 2026-11-17 00:05/);
  assert.deepEqual(c.logged, []);
});

test('cancelar no guarda nada; un fallo al guardar dice qué hacer y el detalle va al log', async (t) => {
  const files = fakeFiles();
  const c = await shop(t, { reportFiles: files });
  const dir = tempDir(t);

  files.next.path = null;
  assert.deepEqual(ok(await c.call('reports.download', { key: 'ventas', format: 'pdf', period: day('2026-11-15') })), { saved: false });
  assert.equal(files.pdfs.length, 0);
  assert.deepEqual(fs.readdirSync(dir), []);

  files.next.path = path.join(dir, 'no-existe', 'reporte.xlsx');
  const missing = await c.call('reports.download', { key: 'ventas', format: 'xlsx', period: day('2026-11-15') });
  assert.deepEqual([missing.ok, missing.message], [false, SAVE_MESSAGES.missing]);
  assert.equal(c.logged.length, 1);
  assert.equal(c.logged[0].screen, '#/reportes/ventas');
  assert.match(c.logged[0].error.message, /ENOENT/);

  // Una carpeta en el lugar del archivo: no se puede escribir encima.
  fs.mkdirSync(path.join(dir, 'ocupado.xlsx'));
  files.next.path = path.join(dir, 'ocupado.xlsx');
  const busy = await c.call('reports.download', { key: 'inventario', format: 'xlsx' });
  assert.equal(busy.ok, false);
  assert.ok([SAVE_MESSAGES.busy, SAVE_MESSAGES.other].includes(busy.message), busy.message);
  assert.equal(c.logged.length, 2);

  // Si la conversión a PDF falla, el mensaje es el general y el detalle va al log.
  files.next.path = path.join(dir, 'roto.pdf');
  files.renderPdf = async () => {
    throw new Error('printToPDF falló');
  };
  const broken = await c.call('reports.download', { key: 'inventario', format: 'pdf' });
  assert.equal(broken.ok, false);
  assert.match(broken.message, /Intentar de nuevo/);
  assert.equal(c.logged.at(-1).error.message, 'printToPDF falló');
  assert.equal(fs.existsSync(path.join(dir, 'roto.pdf')), false);
});

test('una escritura cortada a la mitad deja el archivo anterior como estaba y no deja nada a medias', async (t) => {
  const files = fakeFiles();
  const c = await shop(t, { reportFiles: files });
  const dir = tempDir(t);
  const target = path.join(dir, 'ventas.xlsx');
  fs.writeFileSync(target, 'el reporte de ayer');
  files.writeFile = async (file, content) => {
    await fs.promises.writeFile(file, content.subarray(0, content.length / 2));
    throw Object.assign(new Error('ENOSPC: no queda espacio'), { code: 'ENOSPC' });
  };
  files.next.path = target;
  const full = await c.call('reports.download', { key: 'ventas', format: 'xlsx', period: day('2026-11-15') });
  assert.deepEqual([full.ok, full.message], [false, SAVE_MESSAGES.full]);
  assert.equal(fs.readFileSync(target, 'utf8'), 'el reporte de ayer');
  assert.deepEqual(fs.readdirSync(dir), ['ventas.xlsx']);
  assert.match(c.logged.at(-1).error.message, /ENOSPC/);

  // Si no se puede reemplazar (una carpeta con archivos en ese nombre), tampoco queda el archivo aparte.
  delete files.writeFile;
  fs.mkdirSync(path.join(dir, 'ocupado.xlsx'));
  fs.writeFileSync(path.join(dir, 'ocupado.xlsx', 'dentro.txt'), 'x');
  files.next.path = path.join(dir, 'ocupado.xlsx');
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'xlsx' })).ok, false);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['ocupado.xlsx', 'ventas.xlsx']);

  // Una escritura entera reemplaza el archivo anterior.
  files.next.path = target;
  ok(await c.call('reports.download', { key: 'ventas', format: 'xlsx', period: day('2026-11-15') }));
  assert.equal(readXlsx(fs.readFileSync(target)).sheets[0].rows[0][0], 'Reporte Ventas');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['ocupado.xlsx', 'ventas.xlsx']);
});

test('con un diálogo abierto no se abre otro, aunque se salga de la pantalla y se vuelva', async (t) => {
  const files = fakeFiles();
  const c = await shop(t, { reportFiles: files });
  const dir = tempDir(t);
  let release;
  files.next = { path: path.join(dir, 'primero.pdf'), during: () => new Promise((resolve) => (release = resolve)) };
  const first = c.call('reports.download', { key: 'inventario', format: 'pdf' });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await c.call('reports.download', { key: 'ventas', format: 'xlsx', period: day('2026-11-15') });
  assert.deepEqual([second.ok, second.message], [false, DOWNLOAD_RUNNING]);
  assert.equal(files.dialogs.length, 1);
  release();
  assert.equal(ok(await first).fileName, 'primero.pdf');
  // Terminada la primera, se puede descargar otra; también después de cancelar o de un fallo.
  files.next = { path: null };
  assert.deepEqual(ok(await c.call('reports.download', { key: 'inventario', format: 'pdf' })), { saved: false });
  files.next = { path: path.join(dir, 'no-existe', 'x.pdf') };
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'pdf' })).ok, false);
  files.next = { path: path.join(dir, 'segundo.pdf') };
  ok(await c.call('reports.download', { key: 'inventario', format: 'pdf' }));
  assert.equal(files.dialogs.length, 4);
});

test('la capa de datos revisa el formato, el periodo y el permiso antes y después del diálogo', async (t) => {
  const files = fakeFiles();
  const c = await shop(t, { reportFiles: files });
  const dir = tempDir(t);
  const fails = async (args, field, message) => {
    const response = await c.call('reports.download', args);
    assert.equal(response.ok, false);
    assert.deepEqual([response.field, response.message], [field, message]);
  };
  await fails({ key: 'ventas', period: day('2026-11-15') }, null, FORMAT_MISSING);
  await fails({ key: 'ventas', format: 'docx', period: day('2026-11-15') }, null, FORMAT_MISSING);
  await fails({ key: 'ventas', format: '__proto__', period: day('2026-11-15') }, null, FORMAT_MISSING);
  await fails({ key: 'otro', format: 'pdf' }, null, REPORT_MISSING);
  await fails({ key: 'ventas', format: 'pdf', period: range('2026-11-15', '2026-11-14') }, 'to', RANGE_ORDER);
  await fails(null, null, FORMAT_MISSING);
  assert.equal(files.dialogs.length, 0);

  // La sesión se cierra mientras el diálogo está abierto: no se guarda nada.
  files.next = { path: path.join(dir, 'tarde.pdf'), during: () => c.sessions.logout() };
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'pdf' })).message, LOGIN_REQUIRED);
  assert.equal(files.pdfs.length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'tarde.pdf')), false);
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'pdf' })).message, LOGIN_REQUIRED);
  assert.equal(files.dialogs.length, 1);
});

// reports.view lo tienen todos los puestos, así que con la sesión abierta solo se pierde al desactivar el usuario o al
// pedirle que cambie la clave.
test('si con el diálogo abierto se desactiva el usuario o se le pide cambiar la clave, no se guarda nada', async (t) => {
  const files = fakeFiles();
  const c = await shop(t, { reportFiles: files });
  const dir = tempDir(t);
  const { id } = c.sessions.status().user;
  files.next = {
    path: path.join(dir, 'clave.pdf'),
    during: () => c.db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(id),
  };
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'pdf' })).message, MUST_CHANGE);
  c.db.prepare('UPDATE users SET must_change_password = 0 WHERE id = ?').run(id);
  files.next = { path: path.join(dir, 'inactivo.pdf'), during: () => c.db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(id) };
  assert.equal((await c.call('reports.download', { key: 'inventario', format: 'pdf' })).message, LOGIN_REQUIRED);
  assert.equal(files.pdfs.length, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});
