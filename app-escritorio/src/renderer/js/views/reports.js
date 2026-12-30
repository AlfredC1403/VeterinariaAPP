// Reportes (plan, Fase 9): la lista de los 11 y la pantalla de cada uno, con su periodo, su resumen y sus tablas
// paginadas (RD-18, RD-19). Lo que se dibuja sale de los datos del reporte, los mismos de la descarga.
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { createDatePicker } from '../ui/datepicker.js';
import { createRadioGroup } from '../ui/radio.js';
import { createSelect } from '../ui/select.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { toast } from '../ui/toast.js';
import { formatDateTime, todayLocal } from '../shared/format.js';
import { listMemory } from '../shared/pagination.js';
import {
  NUMERIC_TYPES,
  PERIOD_MODES,
  REPORT_GROUPS,
  REPORT_MISSING,
  REPORTS,
  formatCell,
  monthOptions,
  reportOf,
  resolvePeriod,
} from '../shared/reports.js';

const FIX_PERIOD = 'Corregir el periodo para ver el reporte.';
const DOWNLOADS = [
  { format: 'pdf', label: 'Descargar PDF' },
  { format: 'xlsx', label: 'Descargar Excel' },
];
// Columnas de texto corto que no se parten: un número de venta o un código partido se lee mal.
const NOWRAP_TEXT = new Set(['code', 'rank']);

// El dato principal y, debajo, los datos secundarios de la columna (column.notes), cada uno con su nombre si lo lleva.
function cellContent(column, row) {
  const notes = (column.notes ?? [])
    .map((n) => [n, formatCell(n, row)])
    .filter(([, text]) => text !== '')
    .map(([n, text]) => h('span', { class: n.nowrap ? 'cell-note nowrap' : 'cell-note' }, n.label ? `${n.label}: ${text}` : text));
  return [formatCell(column, row), ...notes];
}

export function renderReports(main) {
  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', { tabindex: '-1' }, 'Reportes'),
        h(
          'p',
          { class: 'muted' },
          'Los reportes de esta sucursal, por día, por mes o por un rango de fechas. Inventario, Por vencer y vencidos y Por acabarse muestran cómo está todo ahora.',
        ),
      ),
    ),
    h(
      'div',
      { class: 'report-groups' },
      REPORT_GROUPS.map((group, i) =>
        h(
          'section',
          { class: 'panel', 'aria-labelledby': `report-group-${i}` },
          h('h2', { id: `report-group-${i}` }, group),
          h(
            'ul',
            { class: 'report-list' },
            REPORTS.filter((r) => r.group === group).map((r) =>
              h(
                'li',
                {},
                h('a', { href: `#/reportes/${r.key}`, class: 'report-link' }, r.title),
                h('p', { class: 'muted small' }, r.description),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function defaultPeriod(today) {
  return { mode: 'day', date: today, month: today.slice(0, 7), from: `${today.slice(0, 7)}-01`, to: today };
}

function reportTable(s) {
  const numeric = (c) => NUMERIC_TYPES.has(c.type);
  // Una cantidad lleva el nombre de su unidad, que puede ser largo: se parte en dos líneas antes que ensanchar la tabla.
  const cellClass = (c) =>
    c.type === 'quantity' ? 'num cell-wrap' : numeric(c) ? 'num nowrap' : NOWRAP_TEXT.has(c.key) || c.type === 'date' ? 'nowrap' : null;
  const totals = s.totals
    ? h(
        'tfoot',
        {},
        h(
          'tr',
          {},
          s.columns.map((c, i) =>
            i === 0
              ? h('th', { scope: 'row' }, s.totals.label)
              : h('td', { class: cellClass(c) }, Object.hasOwn(s.totals.values, c.key) ? formatCell(c, s.totals.values) : ''),
          ),
        ),
      )
    : null;
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'report-table' },
      h('caption', { class: 'visually-hidden' }, s.title),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          s.columns.map((c) => h('th', { scope: 'col', class: numeric(c) ? 'num' : null }, c.label)),
        ),
      ),
      h(
        'tbody',
        {},
        s.rows.map((row) =>
          h(
            'tr',
            { class: row.voided ? 'is-voided' : null },
            s.columns.map((c) => h('td', { class: cellClass(c) }, cellContent(c, row))),
          ),
        ),
      ),
      totals,
    ),
  );
}

export function renderReport(main, { key }) {
  const def = reportOf(key);
  const back = h('p', {}, h('a', { href: '#/reportes', class: 'back-link' }, 'Volver a Reportes'));
  if (!def) {
    main.replaceChildren(
      back,
      h('div', { class: 'page-head' }, h('h1', { tabindex: '-1' }, 'Reportes')),
      emptyState({ message: REPORT_MISSING }),
    );
    return;
  }
  const memoryKey = `reporte-${key}`;
  const saved = listMemory.restore(memoryKey).filters;
  const period = { ...defaultPeriod(todayLocal()), ...(saved.period ?? {}) };
  const pages = { ...(saved.pages ?? {}) };
  const title = h('h1', { tabindex: '-1' }, def.title);
  const asOf = h('p', { class: 'muted', 'aria-live': 'polite' });
  const results = h('div', { class: 'report-results', 'aria-live': 'polite' }, loadingState('Cargando el reporte...'));
  let token = 0;

  const datePicker = createDatePicker({ value: period.date, label: 'Fecha', onChange: () => reload() });
  const fromPicker = createDatePicker({ value: period.from, label: 'Desde', onChange: () => reload() });
  const toPicker = createDatePicker({ value: period.to, label: 'Hasta', onChange: () => reload() });
  const months = monthOptions(todayLocal());
  const monthSelect = createSelect({
    options: months.some((m) => m.value === period.month) ? months : [{ value: period.month, label: period.month }, ...months],
    value: period.month,
    onChange: () => reload(),
  });
  const fields = {
    date: field({ label: 'Fecha', control: datePicker }),
    month: field({ label: 'Mes', control: monthSelect }),
    from: field({ label: 'Desde', control: fromPicker }),
    to: field({ label: 'Hasta', control: toPicker }),
  };
  const modeFields = { day: ['date'], month: ['month'], range: ['from', 'to'] };
  const modes = createRadioGroup({
    label: 'Periodo',
    options: Object.entries(PERIOD_MODES).map(([value, label]) => ({ value, label })),
    value: period.mode,
    onChange: () => {
      showModeFields();
      reload();
    },
  });

  function showModeFields() {
    for (const [name, f] of Object.entries(fields)) f.el.hidden = !modeFields[modes.value].includes(name);
  }

  const current = () => ({
    mode: modes.value,
    date: datePicker.value,
    month: monthSelect.value,
    from: fromPicker.value,
    to: toPicker.value,
  });

  function save() {
    listMemory.save(memoryKey, { filters: { period: current(), pages } });
  }

  function showPeriodProblem(fieldName, message) {
    fields[fieldName]?.setError(message);
    token += 1;
    asOf.textContent = '';
    results.replaceChildren(emptyState({ message: FIX_PERIOD }));
  }

  // Al cambiar el periodo, cada tabla vuelve a su primera página; el tamaño de página se conserva.
  function reload() {
    for (const s of Object.keys(pages)) pages[s] = { ...pages[s], page: 1 };
    load();
  }

  async function load({ paged = null } = {}) {
    const asked = current();
    if (def.periodic) {
      for (const f of Object.values(fields)) f.setError('');
      const resolved = resolvePeriod(asked, todayLocal());
      if (!resolved.ok) {
        showPeriodProblem(resolved.field, resolved.message);
        return;
      }
    }
    save();
    const mine = (token += 1);
    try {
      const report = await call('reports.get', { key, period: def.periodic ? asked : null, pages });
      if (mine !== token) return;
      draw(report, paged);
    } catch (error) {
      if (mine !== token) return;
      if (error instanceof ApiError && error.field && fields[error.field]) {
        showPeriodProblem(error.field, error.message);
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => load() }));
    }
  }

  function sectionPanel(s) {
    const id = `report-section-${s.key}`;
    return h(
      'section',
      { class: 'panel', 'aria-labelledby': id, dataset: { section: s.key } },
      h('h2', { id }, s.title),
      s.note ? h('p', { class: 'muted small' }, s.note) : null,
      s.total === 0
        ? h('p', { class: 'report-empty' }, s.empty)
        : [
            reportTable(s),
            pagination({
              total: s.total,
              page: s.page,
              pageSize: s.pageSize,
              onChange: (next) => {
                pages[s.key] = next;
                load({ paged: s.key });
              },
            }),
          ],
    );
  }

  // Al cambiar de página se redibuja todo con el cálculo nuevo, para que el resumen y las tablas no queden de dos
  // momentos distintos. La sección paginada se arma primero: su paginación es la que recupera el foco.
  function draw(report, paged = null) {
    asOf.textContent = report.asOf ? `Al ${formatDateTime(report.asOf)}` : `Periodo: ${report.period.label}`;
    const first = paged ? report.sections.find((x) => x.key === paged) : null;
    const firstPanel = first ? sectionPanel(first) : null;
    results.replaceChildren(
      h(
        'section',
        { class: 'panel', 'aria-label': 'Resumen' },
        h(
          'dl',
          { class: 'report-summary' },
          report.summary.map((item) =>
            h(
              'div',
              {},
              h('dt', {}, item.label),
              h('dd', { class: 'num' }, formatCell({ key: 'value', type: item.type, empty: item.empty }, item)),
            ),
          ),
        ),
      ),
      ...report.sections.map((x) => (x === first ? firstPanel : sectionPanel(x))),
    );
  }

  // Los dos botones quedan desactivados mientras se guarda uno, para no generar el archivo dos veces (RD-30).
  let downloading = false;
  const downloadButtons = DOWNLOADS.map(({ format, label }) =>
    h('button', { type: 'button', class: 'btn', dataset: { format }, onclick: () => download(format) }, label),
  );

  async function download(format) {
    if (downloading) return;
    if (def.periodic) {
      for (const f of Object.values(fields)) f.setError('');
      const resolved = resolvePeriod(current(), todayLocal());
      if (!resolved.ok) {
        showPeriodProblem(resolved.field, resolved.message);
        return;
      }
    }
    downloading = true;
    const button = downloadButtons.find((b) => b.dataset.format === format);
    for (const b of downloadButtons) b.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Guardando...';
    try {
      const result = await call('reports.download', { key, format, period: def.periodic ? current() : null });
      if (result.saved) toast(`Reporte guardado: ${result.fileName}`);
    } catch (error) {
      if (error instanceof ApiError && error.field && fields[error.field]) showPeriodProblem(error.field, error.message);
      else showError(error);
    } finally {
      downloading = false;
      button.removeAttribute('aria-busy');
      button.textContent = DOWNLOADS.find((d) => d.format === format).label;
      for (const b of downloadButtons) b.disabled = false;
      if (button.isConnected) button.focus();
    }
  }

  main.replaceChildren(
    back,
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, title, h('p', { class: 'muted' }, def.description), asOf),
      h('div', { class: 'report-downloads', role: 'group', 'aria-label': 'Descargar el reporte' }, downloadButtons),
    ),
    // replaceChildren escribiría un null como el texto "null".
    ...(def.periodic
      ? [
          h(
            'div',
            { class: 'report-period' },
            modes.el,
            h('div', { class: 'report-period-fields' }, ...Object.values(fields).map((f) => f.el)),
          ),
        ]
      : []),
    results,
  );
  showModeFields();
  load();
}
