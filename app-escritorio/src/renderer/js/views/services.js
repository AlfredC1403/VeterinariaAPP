import { h } from '../ui/dom.js';
import { textInput } from '../ui/list-filters.js';
import { createListScreen } from '../ui/list-screen.js';
import { openFormModal } from '../ui/form.js';
import { toast } from '../ui/toast.js';
import { keepRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { call } from '../api.js';
import { formatMoney } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { can } from '../shared/permissions.js';
import { cleanText, codeProblem, ITEM_CODE_MAX, ITEM_NAME_MAX, moneyTextProblem, nameProblem, ZERO_PRICE } from '../shared/items.js';

const LIST_KEY = 'servicios';
// Los espacios de más no cuentan y se quitan al guardar: el campo deja escribir un poco más que el máximo.
const TYPING_MARGIN = 10;
const PRICE_EMPTY = 'Ingresar el precio sugerido.';

function serviceDefs(service = null) {
  return [
    {
      name: 'code',
      label: 'Código',
      input: textInput({ maxlength: ITEM_CODE_MAX + TYPING_MARGIN, spellcheck: 'false', value: service?.code ?? '' }),
      hint: 'Con este código se busca al cobrar. No se repite, tampoco con un producto.',
      check: codeProblem,
    },
    {
      name: 'name',
      label: 'Nombre',
      input: textInput({ maxlength: ITEM_NAME_MAX + TYPING_MARGIN, value: service?.name ?? '' }),
      hint: 'Como aparece al cobrar, por ejemplo Consulta general o Baño y corte.',
      check: nameProblem,
    },
    {
      name: 'priceCents',
      label: 'Precio sugerido (L)',
      input: textInput({ inputmode: 'decimal', maxlength: 18, value: service ? centsToPlain(service.priceCents) : '' }),
      hint: 'En esta sucursal. Es el precio que aparecerá al cobrar; en la venta se podrá cambiar.',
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
  const title = h('h1', { tabindex: '-1' }, 'Servicios');
  const list = createListScreen({
    listKey: LIST_KEY,
    api: 'services.list',
    loadingText: 'Cargando servicios...',
    search: { maxlength: ITEM_NAME_MAX, 'aria-label': 'Buscar por nombre o código', placeholder: 'Nombre o código' },
    table,
    empty: emptyContent,
    focusFallback: title,
  });

  function edit(service, button) {
    openServiceForm({
      service,
      done: (saved) => {
        if (!saved) return;
        toast('Servicio guardado.');
        keepRowFocus(button);
        list.reload({}, { showId: saved.id });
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
        list.reload();
      },
    });
  }

  function newService() {
    openServiceForm({
      done: (created) => {
        toast('Servicio creado.');
        // El nuevo está activo: se quitan la búsqueda y el filtro para que se vea en la lista.
        list.resetFilters();
        list.reload({}, { showId: created.id });
      },
    });
  }

  function table(data) {
    const headers = ['Código', 'Servicio', 'Precio sugerido', 'Estado', manage ? 'Acciones' : null].filter(Boolean);
    return h(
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
            headers.map((t) => h('th', { scope: 'col', class: t === 'Precio sugerido' ? 'num head-wrap' : null }, t)),
          ),
        ),
        h(
          'tbody',
          {},
          data.rows.map((s) =>
            h(
              'tr',
              {},
              h('td', { class: 'cell-code' }, s.code),
              h('td', { class: 'cell-name' }, s.name),
              h('td', { class: 'num' }, formatMoney(s.priceCents)),
              h('td', {}, s.active ? 'Activo' : 'Desactivado'),
              manage
                ? h(
                    'td',
                    {},
                    rowActions(
                      s.id,
                      [
                        rowButton('Cambiar', s.name, (el) => edit(s, el)),
                        s.active
                          ? rowButton('Desactivar', s.name, (el) => toggle(s, el), { danger: true })
                          : rowButton('Activar', s.name, (el) => toggle(s, el)),
                      ],
                      { compact: true },
                    ),
                  )
                : null,
            ),
          ),
        ),
      ),
    );
  }

  // Con Activos y sin búsqueda, la lista vacía distingue si no hay ningún servicio o si todos están desactivados.
  function emptyContent({ data, search, status, clear }) {
    const create = manage ? { label: 'Nuevo servicio', onClick: newService } : null;
    if (!data.anyService) {
      return {
        message: manage ? 'Todavía no hay servicios. Crear el primero con Nuevo servicio.' : 'Todavía no hay servicios.',
        action: create,
      };
    }
    if (search) {
      const message =
        status === 'all'
          ? 'Ningún servicio coincide con la búsqueda. Probar con otra palabra.'
          : 'Ningún servicio coincide con la búsqueda. Probar con otra palabra o mostrar Todos.';
      return { message, action: clear };
    }
    if (status === 'inactive') return { message: 'No hay servicios desactivados.', action: clear };
    return { message: 'No hay servicios activos. Para ver los desactivados, elegir Desactivados en Mostrar.', action: create };
  }

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      title,
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newService }, 'Nuevo servicio') : null,
    ),
    list.filtersEl,
    list.results,
  );
  list.reload();
}
