import { h } from '../ui/dom.js';
import { createSelect } from '../ui/select.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { keepRowFocus, restoreRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { openFormModal } from '../ui/form.js';
import { pagination } from '../ui/pagination.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { formatMoney, formatQuantityWithUnit, pluralUnit, quantityToPlain } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { parseQuantity, QUANTITY_SCALE } from '../shared/quantity.js';
import { listMemory } from '../shared/pagination.js';
import { can } from '../shared/permissions.js';
import {
  cleanText,
  codeProblem,
  ITEM_CODE_MAX,
  ITEM_NAME_MAX,
  moneyTextProblem,
  nameProblem,
  PRODUCT_NOT_FOUND,
  SALE_UNIT_NAME_MAX,
  SALE_UNITS_FULL,
  SALE_UNITS_MAX,
  saleUnitNameProblem,
  singleUnitProblem,
  unitLockedProblem,
  ZERO_PRICE,
} from '../shared/items.js';

const LIST_KEY = 'productos';
const SEARCH_DELAY_MS = 250;
const STATUS_OPTIONS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Desactivados' },
  { value: 'all', label: 'Todos' },
];
const ALL_CATEGORIES = 'all';

const priceFor = (cents, unitName) => `${formatMoney(cents)} por ${unitName}`;
const saleUnitPrice = (s) => `${formatMoney(s.priceCents)} por ${s.name.toLowerCase()}`;
const moneyText = (cents) => centsToPlain(cents);
// Una categoría o unidad desactivada se sigue mostrando donde ya está, con la nota.
const catalogLabel = (name, active) => (active ? name : `${name} (desactivada)`);

function input(attrs) {
  return h('input', { class: 'input', type: 'text', autocomplete: 'off', ...attrs });
}

// Una casilla que el formulario lee como cualquier campo: value es verdadero o falso.
function checkboxControl(label, checked) {
  const box = createCheckbox({ label, checked });
  return {
    el: box.el,
    focus: () => box.el.focus(),
    get value() {
      return box.checked;
    },
  };
}

function catalogSelect(label, items, value) {
  return createSelect({
    ariaLabel: label,
    options: items.map((c) => ({ value: c.id, label: catalogLabel(c.name, c.active) })),
    value,
  });
}

function productDefs(options, product = null) {
  const unitLocked = Boolean(product?.saleUnits.length);
  return [
    {
      name: 'code',
      label: 'Código',
      input: input({ maxlength: ITEM_CODE_MAX + 10, spellcheck: 'false', value: product?.code ?? '' }),
      hint: 'Con este código se busca al vender. No se repite.',
      check: codeProblem,
    },
    {
      name: 'name',
      label: 'Nombre',
      input: input({ maxlength: ITEM_NAME_MAX + 10, value: product?.name ?? '' }),
      hint: 'Como aparece al vender, por ejemplo Meloxicam 15 mg.',
      check: nameProblem,
    },
    {
      name: 'categoryId',
      label: 'Categoría',
      control: catalogSelect('Categoría', options.categories, product?.categoryId ?? null),
      check: (v) => (v ? '' : 'Seleccionar la categoría.'),
    },
    {
      name: 'unitId',
      label: 'Unidad',
      control: catalogSelect('Unidad', options.units, product?.unitId ?? null),
      hint: unitLocked
        ? 'No se puede cambiar: el producto ya tiene unidades de venta.'
        : 'En la que se cuenta la existencia, por ejemplo libra o pastilla.',
      check: (v) => {
        if (!v) return 'Seleccionar la unidad.';
        return unitLocked && v !== product.unitId ? unitLockedProblem(product.unitName) : '';
      },
    },
    {
      name: 'costCents',
      label: 'Costo por unidad (L)',
      input: input({ inputmode: 'decimal', maxlength: 18, value: product ? moneyText(product.costCents) : '' }),
      hint: 'Lo que cuesta cada unidad al comprarla. Puede ser 0.',
      check: (v) => moneyTextProblem(v, { empty: 'Ingresar el costo. Puede ser 0.' }),
    },
    {
      name: 'priceCents',
      label: 'Precio de venta por unidad (L)',
      input: input({ inputmode: 'decimal', maxlength: 18, value: product ? moneyText(product.priceCents) : '' }),
      hint: 'En esta sucursal. Para vender por saco o caja, agregar una unidad de venta en el producto.',
      check: (v) => moneyTextProblem(v, { empty: 'Ingresar el precio.', zero: ZERO_PRICE }),
    },
    {
      name: 'allowsFraction',
      plain: true,
      control: checkboxControl('Se vende con fracción, por ejemplo 2.5 libras', product?.allowsFraction ?? false),
    },
    {
      name: 'tracksExpiry',
      plain: true,
      control: checkboxControl('Lleva fecha de vencimiento', product?.tracksExpiry ?? true),
    },
  ];
}

// Lo escrito en la pantalla a lo que guarda la capa de datos: centavos y números de la lista.
function toProduct(v) {
  return {
    code: v.code,
    name: v.name,
    categoryId: v.categoryId,
    unitId: v.unitId,
    costCents: parseMoney(v.costCents).value,
    priceCents: parseMoney(v.priceCents).value,
    allowsFraction: v.allowsFraction,
    tracksExpiry: v.tracksExpiry,
  };
}

function sameProduct(p, v) {
  return (
    cleanText(v.code) === p.code &&
    cleanText(v.name) === p.name &&
    v.categoryId === p.categoryId &&
    v.unitId === p.unitId &&
    v.costCents === p.costCents &&
    v.priceCents === p.priceCents &&
    v.allowsFraction === p.allowsFraction &&
    v.tracksExpiry === p.tracksExpiry
  );
}

// Antes de abrir el formulario se piden las categorías y unidades para elegir. Sin ninguna, se dice dónde agregarlas.
async function openProductForm({ product = null, done }) {
  let options;
  try {
    options = await call('products.options', { categoryId: product?.categoryId, unitId: product?.unitId });
  } catch (error) {
    showError(error);
    return;
  }
  if (!options.categories.length || !options.units.length) {
    openModal({
      title: 'Faltan categorías o unidades',
      size: 'sm',
      body: h(
        'p',
        {},
        'Para crear un producto hace falta al menos una categoría y una unidad activas. Agregarlas en Categorías y unidades, en el menú de la izquierda.',
      ),
    });
    return;
  }
  openFormModal({
    title: product ? 'Cambiar datos del producto' : 'Nuevo producto',
    size: 'lg',
    grid: true,
    submitLabel: product ? 'Guardar' : 'Crear producto',
    defs: productDefs(options, product),
    send: (v) => {
      const values = toProduct(v);
      if (product && sameProduct(product, values)) return null;
      return call(product ? 'products.update' : 'products.create', product ? { id: product.id, ...values } : values);
    },
    done,
  });
}

function priceSummary(p) {
  return [priceFor(p.priceCents, p.unitName), ...p.saleUnits.map(saleUnitPrice)].join(' · ');
}

export function renderProducts(main, { user }) {
  const manage = can(user, 'products.manage');
  let state = listMemory.restore(LIST_KEY);
  let token = 0;
  let timer = null;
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
  const category = createSelect({
    ariaLabel: 'Categoría',
    options: [{ value: ALL_CATEGORIES, label: 'Todas las categorías' }],
    value: ALL_CATEGORIES,
    onChange: () => reload({ page: 1 }),
  });
  category.el.classList.add('select-wide');
  const results = h('div', { class: 'list-results', 'aria-live': 'polite' });
  // Hasta que lleguen las categorías, el select no tiene la guardada: la que vale es la de la memoria (RD-19).
  let categoriesReady = false;

  function save(patch = {}) {
    const categoryId = categoriesReady ? category.value : state.filters.categoryId;
    state = { ...state, ...patch, search: search.value, filters: { status: status.value, categoryId } };
    listMemory.save(LIST_KEY, state);
  }

  async function loadCategories() {
    try {
      const { categories } = await call('products.options', { allCategories: true });
      category.setOptions([
        { value: ALL_CATEGORIES, label: 'Todas las categorías' },
        ...categories.map((c) => ({ value: c.id, label: catalogLabel(c.name, c.active) })),
      ]);
      const saved = state.filters.categoryId;
      if (categories.some((c) => c.id === saved)) category.setValue(saved);
    } catch (error) {
      // Sin la lista, el filtro queda en Todas las categorías y la lista de productos se ve igual.
      if (!(error instanceof ApiError)) reportError(error);
    }
    categoriesReady = true;
  }

  async function reload(patch = {}) {
    clearTimeout(timer);
    save(patch);
    const mine = (token += 1);
    if (!results.firstChild) results.replaceChildren(loadingState('Cargando productos...'));
    try {
      const data = await call('products.list', {
        page: state.page,
        pageSize: state.pageSize,
        search: state.search,
        status: state.filters.status,
        categoryId: state.filters.categoryId === ALL_CATEGORIES ? null : state.filters.categoryId,
      });
      if (mine === token) draw(data);
    } catch (error) {
      if (mine !== token) return;
      if (!(error instanceof ApiError)) reportError(error);
      results.replaceChildren(errorState({ retry: () => reload() }));
    }
  }

  const filtered = () => Boolean(state.search) || state.filters.status !== 'active' || state.filters.categoryId !== ALL_CATEGORIES;

  function clearFilters() {
    search.value = '';
    status.setValue('active');
    category.setValue(ALL_CATEGORIES);
    // El botón Quitar filtros desaparece con la lista nueva: el foco va a la búsqueda y no se pierde en la página.
    search.focus();
    reload({ page: 1 });
  }

  function draw(data) {
    if (data.total === 0) {
      results.replaceChildren(
        emptyState(
          filtered()
            ? {
                message: 'Ningún producto coincide con la búsqueda o los filtros. Probar con otra palabra.',
                action: { label: 'Quitar filtros', onClick: clearFilters },
              }
            : {
                message: manage ? 'Todavía no hay productos. Crear el primero con Nuevo producto.' : 'Todavía no hay productos.',
                action: manage ? { label: 'Nuevo producto', onClick: newProduct } : null,
              },
        ),
      );
      return;
    }
    const rows = data.rows.map((p) =>
      h(
        'tr',
        {},
        h('td', { class: 'nowrap' }, p.code),
        h('td', {}, h('a', { href: `#/productos/${p.id}` }, p.name)),
        h('td', {}, p.categoryName),
        h('td', {}, priceSummary(p)),
        h('td', {}, p.active ? 'Activo' : 'Desactivado'),
      ),
    );
    results.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          {},
          h('caption', { class: 'visually-hidden' }, 'Productos de la sucursal'),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ['Código', 'Producto', 'Categoría', 'Precio en esta sucursal', 'Estado'].map((t) => h('th', { scope: 'col' }, t)),
            ),
          ),
          h('tbody', {}, rows),
        ),
      ),
      pagination({ total: data.total, page: data.page, pageSize: data.pageSize, onChange: (next) => reload(next) }),
    );
  }

  function newProduct() {
    openProductForm({
      done: (created) => {
        toast('Producto creado.');
        location.hash = `#/productos/${created.id}`;
      },
    });
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => reload({ page: 1 }), SEARCH_DELAY_MS);
  });

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      h('h1', {}, 'Productos'),
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newProduct }, 'Nuevo producto') : null,
    ),
    h('div', { class: 'filters' }, search, category.el, status.el),
    results,
  );
  state.filters.categoryId ??= ALL_CATEGORIES;
  results.replaceChildren(loadingState('Cargando productos...'));
  // La lista se pide con el filtro ya puesto en la categoría guardada.
  loadCategories().then(() => reload());
}

function fact(label, value) {
  return [h('dt', {}, label), h('dd', {}, value)];
}

function saleUnitDefs(product, unit = null) {
  const plural = pluralUnit(product.unitName);
  return [
    {
      name: 'name',
      label: 'Nombre',
      input: input({ maxlength: SALE_UNIT_NAME_MAX + 10, value: unit?.name ?? '' }),
      hint: 'Como se dice al vender, por ejemplo Saco de 100 libras o Caja de 30 pastillas.',
      check: saleUnitNameProblem,
    },
    {
      name: 'factor',
      label: `Equivale a, en ${plural}`,
      input: input({ inputmode: 'decimal', maxlength: 18, value: unit ? quantityToPlain(unit.factorMilli) : '' }),
      hint: product.allowsFraction ? `Cuántas ${plural} trae. Admite hasta 3 decimales.` : `Cuántas ${plural} trae, en número entero.`,
      check: (v) => {
        const parsed = parseQuantity(v, { allowFraction: product.allowsFraction });
        if (!parsed.ok) return parsed.error;
        return parsed.value === QUANTITY_SCALE ? singleUnitProblem(product.unitName) : '';
      },
    },
    {
      name: 'priceCents',
      label: 'Precio (L)',
      input: input({ inputmode: 'decimal', maxlength: 18, value: unit ? moneyText(unit.priceCents) : '' }),
      hint: 'En esta sucursal.',
      check: (v) => moneyTextProblem(v, { empty: 'Ingresar el precio.', zero: ZERO_PRICE }),
    },
  ];
}

export function renderProduct(main, { user, id }) {
  const manage = can(user, 'products.manage');
  let product = null;
  // Siempre el mismo elemento: restoreRowFocus reconoce la lista por él.
  const unitsList = h('div', { class: 'list-results' });

  async function load() {
    main.replaceChildren(backLink(), loadingState('Cargando el producto...'));
    try {
      product = await call('products.get', { id });
      draw();
    } catch (error) {
      if (error instanceof ApiError && error.code === PRODUCT_NOT_FOUND) {
        main.replaceChildren(
          backLink(),
          h('div', { class: 'page-head' }, h('h1', {}, 'Producto no encontrado')),
          emptyState({ message: error.message, action: h('a', { href: '#/productos', class: 'btn' }, 'Volver a Productos') }),
        );
        return;
      }
      // Un error de la capa de datos ya quedó en el log.
      if (!(error instanceof ApiError)) reportError(error);
      main.replaceChildren(backLink(), errorState({ retry: load }));
    }
  }

  function backLink() {
    return h('a', { href: '#/productos', class: 'back-link' }, 'Volver a Productos');
  }

  // La pantalla se dibuja de nuevo al guardar: focus dice qué botón recibe el foco, para no dejarlo en la página.
  function saved(next, message, focus) {
    product = next;
    toast(message);
    draw();
    // Espera a que se cierre el modal, si el cambio vino de uno: al cerrarse, el modal mueve el foco.
    setTimeout(() => {
      const target = focus && main.querySelector(`[data-focus="${focus}"]`);
      if (target) target.focus();
      else restoreRowFocus(unitsList, main.querySelector('#product-prices'));
    });
  }

  function edit() {
    openProductForm({ product, done: (next) => next && saved(next, 'Datos guardados.', 'edit') });
  }

  function addSaleUnit() {
    if (product.saleUnits.length >= SALE_UNITS_MAX) {
      openModal({ title: 'No se pueden agregar más unidades de venta', size: 'sm', body: h('p', {}, SALE_UNITS_FULL) });
      return;
    }
    openFormModal({
      title: 'Agregar unidad de venta',
      size: 'md',
      submitLabel: 'Agregar',
      defs: saleUnitDefs(product),
      send: (v) =>
        call('saleUnits.create', {
          itemId: product.id,
          name: v.name,
          factorMilli: parseQuantity(v.factor, { allowFraction: product.allowsFraction }).value,
          priceCents: parseMoney(v.priceCents).value,
        }),
      done: (next) => saved(next, 'Unidad de venta agregada.', 'add-unit'),
    });
  }

  function editSaleUnit(unit, button) {
    openFormModal({
      title: 'Cambiar unidad de venta',
      size: 'md',
      submitLabel: 'Guardar',
      defs: saleUnitDefs(product, unit),
      send: (v) => {
        const values = {
          name: v.name,
          factorMilli: parseQuantity(v.factor, { allowFraction: product.allowsFraction }).value,
          priceCents: parseMoney(v.priceCents).value,
        };
        const same =
          cleanText(values.name) === unit.name && values.factorMilli === unit.factorMilli && values.priceCents === unit.priceCents;
        return same ? null : call('saleUnits.update', { id: unit.id, ...values });
      },
      done: (next) => {
        if (!next) return;
        keepRowFocus(button);
        saved(next, 'Unidad de venta guardada.');
      },
    });
  }

  function toggleSaleUnit(unit, button) {
    runRowAction(button, {
      confirm: unit.active
        ? {
            title: 'Desactivar unidad de venta',
            message: `${product.name} ya no se podrá vender por ${unit.name.toLowerCase()}. Se puede volver a activar.`,
            confirmLabel: 'Desactivar',
            danger: true,
          }
        : null,
      action: async () => {
        product = await call('saleUnits.setActive', { id: unit.id, active: !unit.active });
      },
      done: () => saved(product, unit.active ? 'Unidad de venta desactivada.' : 'Unidad de venta activada.'),
    });
  }

  function toggleProduct(button) {
    const wasActive = product.active;
    runRowAction(button, {
      confirm: wasActive
        ? {
            title: 'Desactivar producto',
            message: `${product.name} deja de aparecer en la lista de productos activos y no se podrá vender. Lo registrado se conserva, y se puede volver a activar.`,
            confirmLabel: 'Desactivar producto',
            danger: true,
          }
        : null,
      action: async () => {
        product = await call('products.setActive', { id: product.id, active: !wasActive });
      },
      done: () => saved(product, wasActive ? 'Producto desactivado.' : 'Producto activado.', 'state'),
    });
  }

  function saleUnitsTable() {
    const base = { name: product.unitName, factorMilli: QUANTITY_SCALE, priceCents: product.priceCents, base: true, active: true };
    const rows = [base, ...product.saleUnits].map((unit) =>
      h(
        'tr',
        {},
        h('td', {}, unit.base ? `${unit.name} (unidad del producto)` : unit.name),
        h('td', {}, formatQuantityWithUnit(unit.factorMilli, product.unitName)),
        h('td', { class: 'num' }, formatMoney(unit.priceCents)),
        h('td', {}, unit.active ? 'Activa' : 'Desactivada'),
        manage
          ? h(
              'td',
              {},
              unit.base
                ? h('span', { class: 'muted small' }, 'Se cambia en Cambiar datos')
                : rowActions(unit.id, [
                    rowButton('Cambiar', unit.name, (el) => editSaleUnit(unit, el)),
                    unit.active
                      ? rowButton('Desactivar', unit.name, (el) => toggleSaleUnit(unit, el), { danger: true })
                      : rowButton('Activar', unit.name, (el) => toggleSaleUnit(unit, el)),
                  ]),
            )
          : null,
      ),
    );
    return h(
      'div',
      { class: 'table-wrap' },
      h(
        'table',
        {},
        h('caption', { class: 'visually-hidden' }, 'Unidades de venta'),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            ['Se vende por', 'Equivale a', 'Precio', 'Estado', manage ? 'Acciones' : null]
              .filter(Boolean)
              .map((t) => h('th', { scope: 'col', class: t === 'Precio' ? 'num' : null }, t)),
          ),
        ),
        h('tbody', {}, rows),
      ),
    );
  }

  function draw() {
    const p = product;
    unitsList.replaceChildren(saleUnitsTable());
    main.replaceChildren(
      backLink(),
      h(
        'div',
        { class: 'page-head' },
        h('h1', {}, p.name),
        manage ? h('button', { type: 'button', class: 'btn btn-primary', 'data-focus': 'edit', onclick: edit }, 'Cambiar datos') : null,
      ),
      h(
        'div',
        { class: 'wide-panels' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'product-data' },
          h('h2', { id: 'product-data' }, 'Datos'),
          h(
            'dl',
            { class: 'facts' },
            ...fact('Código', p.code),
            ...fact('Categoría', catalogLabel(p.categoryName, p.categoryActive)),
            ...fact('Unidad', catalogLabel(p.unitName, p.unitActive)),
            ...fact('Se vende con fracción', p.allowsFraction ? 'Sí' : 'No'),
            ...fact('Lleva vencimiento', p.tracksExpiry ? 'Sí' : 'No'),
            ...fact('Costo por unidad', priceFor(p.costCents, p.unitName)),
            ...fact('Estado', p.active ? 'Activo' : 'Desactivado'),
          ),
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'product-prices' },
          h(
            'div',
            { class: 'panel-head' },
            h('h2', { id: 'product-prices', tabindex: '-1' }, 'Precio en esta sucursal'),
            manage
              ? h(
                  'button',
                  { type: 'button', class: 'btn btn-small', 'data-focus': 'add-unit', onclick: addSaleUnit },
                  'Agregar unidad de venta',
                )
              : null,
          ),
          h(
            'p',
            { class: 'muted small' },
            'El precio nuevo se usa desde la próxima venta. Las ventas ya hechas conservan el precio que tenían y cada cambio queda en la auditoría.',
          ),
          unitsList,
        ),
        manage
          ? h(
              'section',
              { class: 'panel', 'aria-labelledby': 'product-state' },
              h(
                'div',
                { class: 'panel-head' },
                h('h2', { id: 'product-state' }, p.active ? 'Dejar de vender este producto' : 'Producto desactivado'),
                h(
                  'button',
                  {
                    type: 'button',
                    class: p.active ? 'btn btn-danger' : 'btn',
                    'data-focus': 'state',
                    onclick: (e) => toggleProduct(e.currentTarget),
                  },
                  p.active ? 'Desactivar producto' : 'Activar producto',
                ),
              ),
              h('p', { class: 'muted' }, 'Desactivar no borra nada: lo registrado del producto se conserva.'),
            )
          : null,
      ),
    );
  }

  load();
}
