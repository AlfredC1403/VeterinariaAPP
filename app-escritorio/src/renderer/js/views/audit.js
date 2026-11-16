import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { field } from '../ui/field.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatDateTime } from '../shared/format.js';
import { listMemory } from '../shared/pagination.js';
import { auditDetail } from '../shared/audit-detail.js';

const LIST_KEY = 'auditoria';
const ALL = '';

// Consulta de la auditoría (RD-33): solo lectura, con filtros que se conservan al volver a la pantalla (RD-19).
export function renderAudit(main) {
  let state = listMemory.restore(LIST_KEY);
  const filters = { userId: ALL, action: ALL, from: '', to: '', ...state.filters };
  const results = h('div', { 'aria-live': 'polite' });
  const userSelect = createSelect({
    ariaLabel: 'Persona',
    options: [{ value: ALL, label: 'Todas las personas' }],
    value: filters.userId,
    onChange: () => reload({ page: 1 }),
  });
  const actionSelect = createSelect({
    ariaLabel: 'Acción',
    options: [{ value: ALL, label: 'Todas las acciones' }],
    value: filters.action,
    onChange: () => reload({ page: 1 }),
  });
  const from = createDatePicker({ value: filters.from, onChange: () => reload({ page: 1 }) });
  const to = createDatePicker({ value: filters.to, onChange: () => reload({ page: 1 }) });
  const fromField = field({ label: 'Desde', control: from });
  const toField = field({ label: 'Hasta', control: to });
  const userField = field({ label: 'Persona', control: userSelect });
  const actionField = field({ label: 'Acción', control: actionSelect });
  const dateFields = { from: [from, fromField], to: [to, toField] };
  let token = 0;

  function currentFilters() {
    return { userId: userSelect.value ?? ALL, action: actionSelect.value ?? ALL, from: from.value, to: to.value };
  }

  // La fecha mal escrita se marca junto al campo y no se consulta hasta corregirla (RD-22).
  function datesValid() {
    let ok = true;
    for (const [picker, ui] of Object.values(dateFields)) {
      const problem = picker.error();
      ui.setError(problem);
      if (problem) ok = false;
    }
    return ok;
  }

  async function reload(patch = {}) {
    if (!datesValid()) return;
    state = { ...state, ...patch, filters: currentFilters() };
    listMemory.save(LIST_KEY, state);
    const mine = (token += 1);
    const f = state.filters;
    try {
      const data = await call('audit.list', {
        page: state.page,
        pageSize: state.pageSize,
        userId: f.userId === ALL ? null : f.userId,
        action: f.action === ALL ? null : f.action,
        from: f.from || null,
        to: f.to || null,
      });
      if (mine === token) draw(data);
    } catch (error) {
      if (mine !== token) return;
      const dates = error instanceof ApiError && dateFields[error.field];
      if (dates) {
        dates[1].setError(error.message);
        results.replaceChildren();
        return;
      }
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  function clearFilters() {
    userSelect.setValue(ALL);
    actionSelect.setValue(ALL);
    from.value = '';
    to.value = '';
    reload({ page: 1 });
  }

  function draw(data) {
    if (data.total === 0) {
      const f = state.filters;
      const filtered = f.userId !== ALL || f.action !== ALL || f.from || f.to;
      results.replaceChildren(
        emptyState({
          message: filtered
            ? 'Ningún registro coincide con los filtros. Cambiar las fechas o quitar los filtros.'
            : 'Todavía no hay registros en la auditoría.',
          action: filtered ? { label: 'Quitar filtros', onClick: clearFilters } : null,
        }),
      );
      return;
    }
    const rows = data.rows.map((r) =>
      h(
        'tr',
        {},
        h('td', { class: 'nowrap' }, formatDateTime(r.occurredAt)),
        h('td', { class: 'cell-label' }, r.userName ?? 'Sin usuario'),
        h('td', { class: 'cell-label' }, r.actionLabel),
        h('td', {}, auditDetail(r)),
      ),
    );
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Registros de la auditoría, del más nuevo al más viejo'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Fecha y hora', 'Persona', 'Acción', 'Detalle'].map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  async function loadOptions() {
    try {
      const options = await call('audit.options');
      userSelect.setOptions([
        { value: ALL, label: 'Todas las personas' },
        ...options.users.map((u) => ({ value: u.id, label: u.fullName, detail: u.active ? u.username : `${u.username}, desactivado` })),
      ]);
      actionSelect.setOptions([{ value: ALL, label: 'Todas las acciones' }, ...options.actions]);
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
    }
  }

  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Auditoría')),
    h('p', { class: 'muted' }, 'Quién hizo cada acción y cuándo. Estos registros no se pueden cambiar ni borrar.'),
    h('div', { class: 'filters filters-labeled' }, userField.el, actionField.el, fromField.el, toField.el),
    results,
  );
  results.replaceChildren(loadingState('Cargando auditoría...'));
  // Primero las opciones: así la persona y la acción guardadas en los filtros se pueden volver a elegir.
  loadOptions().then(() => {
    userSelect.setValue(filters.userId);
    actionSelect.setValue(filters.action);
    reload();
  });
}
