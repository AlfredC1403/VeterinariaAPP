import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { openFormModal } from '../ui/form.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { keepRowFocus, restoreRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatMoney } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { listMemory } from '../shared/pagination.js';
import { can } from '../shared/permissions.js';
import { cleanText, codeProblem, ITEM_CODE_MAX, ITEM_NAME_MAX, moneyTextProblem, nameProblem, ZERO_PRICE } from '../shared/items.js';

const LIST_KEY = 'servicios';
const SEARCH_DELAY_MS = 250;
const STATUS_OPTIONS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Desactivados' },
  { value: 'all', label: 'Todos' },
];
// Los espacios de más no cuentan y se quitan al guardar: el campo deja escribir un poco más que el máximo.
const TYPING_MARGIN = 10;
const PRICE_EMPTY = 'Ingresar el precio sugerido.';

function input(attrs) {
  return h('input', { class: 'input', type: 'text', autocomplete: 'off', ...attrs });
}

function serviceDefs(service = null) {
  return [
    {
      name: 'code',
      label: 'Código',
      input: input({ maxlength: ITEM_CODE_MAX + TYPING_MARGIN, spellcheck: 'false', value: service?.code ?? '' }),
      hint: 'Con este código se busca al cobrar. No se repite, tampoco con un producto.',
      check: codeProblem,
    },
    {
      name: 'name',
      label: 'Nombre',
      input: input({ maxlength: ITEM_NAME_MAX + TYPING_MARGIN, value: service?.name ?? '' }),
      hint: 'Como aparece al cobrar, por ejemplo Consulta general o Baño y corte.',
      check: nameProblem,
    },
    {
      name: 'priceCents',
      label: 'Precio sugerido (L)',
      input: input({ inputmode: 'decimal', maxlength: 18, value: service ? centsToPlain(service.priceCents) : '' }),
      hint: 'En esta sucursal. Al cobrar se puede cambiar.',
      check: (v) => moneyTextProblem(v, { empty: PRICE_EMPTY, zero: ZERO_PRICE }),
    },
  ];
}

function openServiceForm({ service = null, done }) {
  openFormModal({
    title: service ? 'Cambiar servicio' : 'Nuevo servicio',
    size: 'md',
    submitLabel: service ? 'Guardar' : 'Crear servicio',
    defs: serviceDefs(service),
    send: (v) => {
      const values = { code: v.code, name: v.name, priceCents: parseMoney(v.priceCents).value };
      if (service && cleanText(v.code) === service.code && cleanText(v.name) === service.name && values.priceCents === service.priceCents) {
        return null;
      }
      return call(service ? 'services.update' : 'services.create', service ? { id: service.id, ...values } : values);
    },
    done,
  });
}

export function renderServices(main, { user }) {
  const manage = can(user, 'products.manage');
  let state = listMemory.restore(LIST_KEY);
  let token = 0;
  let timer = null;
  const title = h('h1', { tabindex: '-1' }, 'Servicios');
  const search = input({
    maxlength: ITEM_NAME_MAX,
    value: state.search,
    'aria-label': 'Buscar por nombre o código',
    placeholder: 'Nombre o código',
  });
  const status = createSelect({
    ariaLabel: 'Mostrar',
    options: STATUS_OPTIONS,
    value: state.filters.status ?? 'active',
    onChange: () => reload({ page: 1 }),
  });
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });

  function save(patch = {}) {
    state = { ...state, ...patch, search: search.value, filters: { status: status.value } };
    listMemory.save(LIST_KEY, state);
  }

  // showId: después de crear, la lista va a la página donde quedó el servicio nuevo.
  async function reload(patch = {}, { showId = null } = {}) {
    clearTimeout(timer);
    save(patch);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState('Cargando servicios...'));
    try {
      const data = await call('services.list', {
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        status: state.filters.status,
        showId,
      });
      if (mine !== token) return;
      if (data.page !== state.page) save({ page: data.page });
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  const filtered = () => Boolean(state.search) || state.filters.status !== 'active';

  function clearFilters() {
    search.value = '';
    status.setValue('active');
  }

  function edit(service, button) {
    openServiceForm({
      service,
      done: (saved) => {
        if (!saved) return;
        toast('Servicio guardado.');
        keepRowFocus(button);
        reload();
      },
    });
  }

  function toggle(service, button) {
    runRowAction(button, {
      confirm: service.active
        ? {
            title: 'Desactivar servicio',
            message: `${service.name} ya no se podrá cobrar. Lo registrado se conserva, y se puede volver a activar.`,
            confirmLabel: 'Desactivar',
            danger: true,
          }
        : null,
      action: () => call('services.setActive', { id: service.id, active: !service.active }),
      done: () => {
        toast(service.active ? 'Servicio desactivado.' : 'Servicio activado.');
        reload();
      },
    });
  }

  function newService() {
    openServiceForm({
      done: (created) => {
        toast('Servicio creado.');
        // El nuevo está activo: se quitan la búsqueda y el filtro para que se vea en la lista.
        clearFilters();
        reload({}, { showId: created.id });
      },
    });
  }

  function draw(data) {
    if (data.total === 0) {
      results.replaceChildren(
        emptyState(
          filtered()
            ? {
                message: 'Ningún servicio coincide con la búsqueda o el filtro. Probar con otra palabra.',
                action: {
                  label: 'Quitar filtros',
                  onClick: () => {
                    clearFilters();
                    reload({ page: 1 });
                  },
                },
              }
            : {
                message: manage ? 'Todavía no hay servicios. Crear el primero con Nuevo servicio.' : 'Todavía no hay servicios.',
                action: manage ? { label: 'Nuevo servicio', onClick: newService } : null,
              },
        ),
      );
      restoreRowFocus(results, title);
      return;
    }
    const headers = ['Código', 'Servicio', 'Precio sugerido', 'Estado', manage ? 'Acciones' : null].filter(Boolean);
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Servicios de la sucursal'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              headers.map((t) => h('th', { scope: 'col', class: t === 'Precio sugerido' ? 'num' : null }, t)),
            ),
          ),
          h(
            'tbody',
            {},
            data.rows.map((s) =>
              h(
                'tr',
                {},
                h('td', { class: 'nowrap' }, s.code),
                h('td', { class: 'cell-name' }, s.name),
                h('td', { class: 'num' }, formatMoney(s.priceCents)),
                h('td', {}, s.active ? 'Activo' : 'Desactivado'),
                manage
                  ? h(
                      'td',
                      {},
                      rowActions(s.id, [
                        rowButton('Cambiar', s.name, (el) => edit(s, el)),
                        s.active
                          ? rowButton('Desactivar', s.name, (el) => toggle(s, el), { danger: true })
                          : rowButton('Activar', s.name, (el) => toggle(s, el)),
                      ]),
                    )
                  : null,
              ),
            ),
          ),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
    restoreRowFocus(results, title);
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => reload({ page: 1 }), SEARCH_DELAY_MS);
  });

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      title,
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newService }, 'Nuevo servicio') : null,
    ),
    h('div', { class: 'filters' }, search, status.el),
    results,
  );
  reload();
}
