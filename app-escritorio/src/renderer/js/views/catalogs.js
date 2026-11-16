import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { confirmDialog } from '../ui/modal.js';
import { openFormModal } from '../ui/form.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { listMemory } from '../shared/pagination.js';
import { can } from '../shared/permissions.js';
import { CATALOG_NAME_MAX, catalogNameProblem, cleanCatalogName } from '../shared/catalog.js';

// Textos de cada lista. api es el prefijo de las funciones de la capa de datos.
const PANELS = [
  {
    kind: 'category',
    api: 'categories',
    memory: 'categorias',
    title: 'Categorías',
    newLabel: 'Nueva categoría',
    addLabel: 'Agregar categoría',
    hint: 'Agrupa los productos, por ejemplo Medicinas o Alimento.',
    empty: 'Todavía no hay categorías. Escribir el nombre de la primera arriba y hacer clic en Agregar categoría.',
    active: 'Activa',
    inactive: 'Desactivada',
    created: 'Categoría agregada.',
    renamed: 'Nombre cambiado.',
    deactivated: 'Categoría desactivada.',
    activated: 'Categoría activada.',
    deactivateText: (name) =>
      `${name} ya no se podrá elegir para otros productos. Los productos que la tienen la conservan, y se puede volver a activar.`,
  },
  {
    kind: 'unit',
    api: 'units',
    memory: 'unidades',
    title: 'Unidades',
    newLabel: 'Nueva unidad',
    addLabel: 'Agregar unidad',
    hint: 'En singular, por ejemplo libra, pastilla o frasco de 100 ml. Se guarda en minúscula.',
    empty: 'Todavía no hay unidades. Escribir el nombre de la primera arriba y hacer clic en Agregar unidad.',
    active: 'Activa',
    inactive: 'Desactivada',
    created: 'Unidad agregada.',
    renamed: 'Nombre cambiado.',
    deactivated: 'Unidad desactivada.',
    activated: 'Unidad activada.',
    deactivateText: (name) =>
      `${name} ya no se podrá elegir para otros productos. Los productos que la tienen la conservan, y se puede volver a activar.`,
  },
];

function nameInput(value = '') {
  return h('input', { class: 'input', type: 'text', maxlength: CATALOG_NAME_MAX + 20, autocomplete: 'off', value });
}

function catalogPanel(config, { manage }) {
  let state = listMemory.restore(config.memory);
  let token = 0;
  const headingId = `catalog-${config.kind}`;
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });

  const input = nameInput();
  const newField = field({ label: config.newLabel, control: input, hint: config.hint });
  const addButton = h('button', { type: 'submit', class: 'btn btn-primary' }, config.addLabel);
  // Un formulario propio: Enter en el campo también agrega.
  const addForm = manage
    ? h('form', { class: 'catalog-add', novalidate: true, onsubmit: (event) => add(event) }, newField.el, h('div', {}, addButton))
    : null;

  async function add(event) {
    event.preventDefault();
    if (addButton.getAttribute('aria-disabled')) return;
    const problem = catalogNameProblem(config.kind, input.value);
    newField.setError(problem);
    if (problem) {
      input.focus();
      return;
    }
    // Mientras guarda no responde a otro Enter o clic (RD-30).
    addButton.setAttribute('aria-disabled', 'true');
    try {
      await call(`${config.api}.create`, { name: input.value });
      input.value = '';
      toast(config.created);
      reload();
    } catch (error) {
      if (error instanceof ApiError && error.field === 'name') {
        newField.setError(error.message);
        input.focus();
      } else showError(error);
    } finally {
      addButton.removeAttribute('aria-disabled');
    }
  }

  async function reload(patch = {}) {
    state = { ...state, ...patch };
    listMemory.save(config.memory, state);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState(`Cargando ${config.title.toLowerCase()}...`));
    try {
      const data = await call(`${config.api}.list`, { page: state.page, pageSize: state.pageSize });
      if (mine === token) draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  function rename(entry) {
    openFormModal({
      title: 'Cambiar nombre',
      size: 'sm',
      submitLabel: 'Guardar',
      defs: [
        {
          name: 'name',
          label: 'Nombre',
          input: nameInput(entry.name),
          hint:
            config.kind === 'unit'
              ? 'Los productos con esta unidad muestran el nombre nuevo.'
              : 'Los productos de esta categoría muestran el nombre nuevo.',
          check: (value) => catalogNameProblem(config.kind, value),
        },
      ],
      // Sin cambios, Guardar solo cierra: no hay nada que guardar ni que auditar.
      send: (v) =>
        cleanCatalogName(config.kind, v.name) === entry.name ? null : call(`${config.api}.rename`, { id: entry.id, name: v.name }),
      done: (saved) => {
        if (!saved) return;
        toast(config.renamed);
        reload();
      },
    });
  }

  async function toggle(entry, button) {
    // Un doble clic manda un solo pedido (RD-30).
    if (button.getAttribute('aria-disabled')) return;
    button.setAttribute('aria-disabled', 'true');
    if (entry.active) {
      const ok = await confirmDialog({
        title: `Desactivar ${config.kind === 'unit' ? 'unidad' : 'categoría'}`,
        message: config.deactivateText(entry.name),
        confirmLabel: 'Desactivar',
        danger: true,
      });
      if (!ok) {
        button.removeAttribute('aria-disabled');
        return;
      }
    }
    try {
      await call(`${config.api}.setActive`, { id: entry.id, active: !entry.active });
    } catch (error) {
      showError(error);
      button.removeAttribute('aria-disabled');
      return;
    }
    toast(entry.active ? config.deactivated : config.activated);
    reload();
  }

  function actions(entry) {
    const button = (label, onclick, extra = '') =>
      h(
        'button',
        {
          type: 'button',
          class: `btn btn-small${extra}`,
          'aria-label': `${label}: ${entry.name}`,
          onclick: (e) => onclick(e.currentTarget),
        },
        label,
      );
    return h(
      'div',
      { class: 'row-actions' },
      button('Cambiar nombre', () => rename(entry)),
      entry.active ? button('Desactivar', (el) => toggle(entry, el), ' btn-danger') : button('Activar', (el) => toggle(entry, el)),
    );
  }

  function draw(data) {
    if (data.total === 0) {
      // El campo para agregar ya está encima de la lista: el vacío solo dice cómo usarlo.
      results.replaceChildren(emptyState({ message: manage ? config.empty : `Todavía no hay ${config.title.toLowerCase()}.` }));
      return;
    }
    const headers = ['Nombre', 'Estado', manage ? 'Acciones' : null].filter(Boolean);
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
                h('td', {}, entry.name),
                h('td', {}, entry.active ? config.active : config.inactive),
                manage ? h('td', {}, actions(entry)) : null,
              ),
            ),
          ),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  reload();
  return h('section', { class: 'panel stack', 'aria-labelledby': headingId }, h('h2', { id: headingId }, config.title), addForm, results);
}

export function renderCatalogs(main, { user }) {
  const manage = can(user, 'products.manage');
  main.replaceChildren(
    h('div', { class: 'page-head' }, h('h1', {}, 'Categorías y unidades')),
    h(
      'div',
      { class: 'catalog-grid' },
      PANELS.map((config) => catalogPanel(config, { manage })),
    ),
  );
}
