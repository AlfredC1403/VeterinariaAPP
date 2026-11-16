import { h } from '../ui/dom.js';
import { formFields, openFormModal } from '../ui/form.js';
import { pagination } from '../ui/pagination.js';
import { keepRowFocus, restoreRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { listMemory } from '../shared/pagination.js';
import { formatCount } from '../shared/format.js';
import { can } from '../shared/permissions.js';
import { CATALOG_NAME_MAX, CATALOGS, catalogNameProblem, cleanCatalogName } from '../shared/catalog.js';

const capitalize = (text) => text[0].toUpperCase() + text.slice(1);

// Textos de cada lista, armados con el nombre del catálogo. Categoría y unidad son femeninas: "Nueva", "agregada".
// api es el prefijo de las funciones de la capa de datos.
function panelConfig(kind, { api, memory, hint, renameHint }) {
  const { noun, plural } = CATALOGS[kind];
  const Noun = capitalize(noun);
  return {
    kind,
    api,
    memory,
    hint,
    renameHint,
    title: capitalize(plural),
    plural,
    newLabel: `Nueva ${noun}`,
    addLabel: `Agregar ${noun}`,
    empty: `Todavía no hay ${plural}. Escribir el nombre de la primera arriba y hacer clic en Agregar ${noun}.`,
    created: `${Noun} agregada.`,
    deactivated: `${Noun} desactivada.`,
    activated: `${Noun} activada.`,
    deactivateTitle: `Desactivar ${noun}`,
    deactivateText: (name) =>
      `${name} ya no se podrá elegir para otros productos. Los productos que la tienen la conservan, y se puede volver a activar.`,
  };
}

const PANELS = [
  panelConfig('category', {
    api: 'categories',
    memory: 'categorias',
    hint: 'Agrupa los productos, por ejemplo Medicinas o Alimento.',
    renameHint: 'Los productos de esta categoría muestran el nombre nuevo.',
  }),
  panelConfig('unit', {
    api: 'units',
    memory: 'unidades',
    hint: 'En singular, por ejemplo libra, pastilla o frasco de 100 ml. Se guarda en minúscula.',
    renameHint: 'Los productos con esta unidad muestran el nombre nuevo.',
  }),
];

// Más que el límite: los espacios de más no cuentan y se quitan al guardar, así que el aviso del largo sale al validar.
function nameInput(value = '') {
  return h('input', { class: 'input', type: 'text', maxlength: CATALOG_NAME_MAX + 20, autocomplete: 'off', value });
}

function catalogPanel(config, { manage }) {
  let state = listMemory.restore(config.memory);
  let token = 0;
  const headingId = `catalog-${config.kind}`;
  // Recibe el foco cuando la fila del botón usado ya no está en la página.
  const heading = h('h2', { id: headingId, tabindex: '-1' }, config.title);
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });

  const input = nameInput();
  const fields = formFields([
    { name: 'name', label: config.newLabel, input, hint: config.hint, check: (value) => catalogNameProblem(config.kind, value) },
  ]);
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary' }, config.addLabel);
  // Un formulario propio: Enter en el campo también agrega.
  const addForm = manage
    ? h('form', { class: 'catalog-add', novalidate: true, onsubmit: add }, fields.els, h('div', { class: 'catalog-add-action' }, addButton))
    : null;
  // Un segundo Enter justo después de agregar llega con el campo ya vacío: no hay nada que corregir.
  let justAdded = false;
  input.addEventListener('input', () => (justAdded = false));

  async function add(event) {
    event.preventDefault();
    if (addButton.getAttribute('aria-disabled') || (justAdded && !input.value.trim())) return;
    if (!fields.validate()) return;
    // Mientras guarda no responde a otro Enter o clic (RD-30).
    addButton.setAttribute('aria-disabled', 'true');
    try {
      const created = await call(`${config.api}.create`, { name: input.value });
      input.value = '';
      justAdded = true;
      toast(config.created);
      reload({}, created.id);
    } catch (error) {
      if (!fields.showError(error)) showError(error);
    } finally {
      addButton.removeAttribute('aria-disabled');
    }
  }

  // showId: la lista va a la página donde está ese registro, para que se vea el recién agregado.
  async function reload(patch = {}, showId = null) {
    state = { ...state, ...patch };
    listMemory.save(config.memory, state);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState(`Cargando ${config.plural}...`));
    try {
      const data = await call(`${config.api}.list`, { page: state.page, pageSize: state.pageSize, showId });
      if (mine !== token) return;
      // Con showId la página la decide la capa de datos; se recuerda para volver a ella.
      if (data.page !== state.page) {
        state = { ...state, page: data.page };
        listMemory.save(config.memory, state);
      }
      draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
      restoreRowFocus(results, heading);
    }
  }

  function rename(entry, button) {
    openFormModal({
      title: 'Cambiar nombre',
      size: 'sm',
      submitLabel: 'Guardar',
      defs: [
        {
          name: 'name',
          label: 'Nombre',
          input: nameInput(entry.name),
          hint: config.renameHint,
          check: (value) => catalogNameProblem(config.kind, value),
        },
      ],
      // Sin cambios, Guardar solo cierra: no hay nada que guardar ni que auditar.
      send: (v) =>
        cleanCatalogName(config.kind, v.name) === entry.name ? null : call(`${config.api}.rename`, { id: entry.id, name: v.name }),
      done: (saved) => {
        if (!saved) return;
        toast('Nombre cambiado.');
        keepRowFocus(button);
        reload();
      },
    });
  }

  function toggle(entry, button) {
    runRowAction(button, {
      confirm: entry.active
        ? { title: config.deactivateTitle, message: config.deactivateText(entry.name), confirmLabel: 'Desactivar', danger: true }
        : null,
      action: () => call(`${config.api}.setActive`, { id: entry.id, active: !entry.active }),
      done: () => {
        toast(entry.active ? config.deactivated : config.activated);
        reload();
      },
    });
  }

  function actions(entry) {
    return rowActions(
      entry.id,
      [
        rowButton('Cambiar nombre', entry.name, (el) => rename(entry, el)),
        entry.active
          ? rowButton('Desactivar', entry.name, (el) => toggle(entry, el), { danger: true })
          : rowButton('Activar', entry.name, (el) => toggle(entry, el)),
      ],
      { compact: true },
    );
  }

  function draw(data) {
    if (data.total === 0) {
      // El campo para agregar ya está encima de la lista: el vacío solo dice cómo usarlo.
      results.replaceChildren(emptyState({ message: manage ? config.empty : `Todavía no hay ${config.plural}.` }));
      restoreRowFocus(results, heading);
      return;
    }
    const headers = ['Nombre', 'Productos', 'Estado', manage ? 'Acciones' : null].filter(Boolean);
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, config.title),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              headers.map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h(
            'tbody',
            {},
            data.rows.map((entry) =>
              h(
                'tr',
                {},
                h('td', { class: 'cell-name' }, entry.name),
                h('td', { class: 'num' }, formatCount(entry.products)),
                h('td', {}, entry.active ? 'Activa' : 'Desactivada'),
                manage ? h('td', {}, actions(entry)) : null,
              ),
            ),
          ),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
    restoreRowFocus(results, heading);
  }

  reload();
  return h('section', { class: 'panel stack', 'aria-labelledby': headingId }, heading, addForm, results);
}

export function renderCatalogs(main, { user }) {
  const manage = can(user, 'products.manage');
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Categorías y unidades')),
    h(
      'div',
      { class: 'stack catalog-list' },
      PANELS.map((config) => catalogPanel(config, { manage })),
    ),
  );
}
