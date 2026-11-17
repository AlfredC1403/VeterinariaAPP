import { h } from '../ui/dom.js';
import { textInput } from '../ui/list-filters.js';
import { createListScreen } from '../ui/list-screen.js';
import { catalogLabel, createCategoryFilter } from '../ui/category-filter.js';
import { createSelect } from '../ui/select.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { keepRowFocus, restoreRowFocus, rowActions, rowButton, runRowAction } from '../ui/row-actions.js';
import { openFormModal } from '../ui/form.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { attentionChanged } from '../ui/attention.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { formatMoney, formatQuantityWithUnit, pluralUnit, quantityToPlain } from '../shared/format.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { parseQuantity, QUANTITY_SCALE } from '../shared/quantity.js';
import { can } from '../shared/permissions.js';
import {
  cleanText,
  codeProblem,
  ITEM_CODE_MAX,
  ITEM_NAME_MAX,
  ITEM_SEARCH,
  moneyTextProblem,
  nameProblem,
  PRODUCT_NOT_FOUND,
  SALE_UNIT_NAME_MAX,
  SALE_UNITS_FULL,
  SALE_UNITS_MAX,
  saleUnitNameProblem,
  singleUnitProblem,
  unitLockedProblem,
  unitMovedProblem,
  FACTOR_LOCKED,
  ZERO_PRICE,
} from '../shared/items.js';
import { createHistory, openAdjustModal, stockPanel } from './product-stock.js';

const LIST_KEY = 'productos';

const priceFor = (cents, unitName) => `${formatMoney(cents)} por ${unitName}`;
const saleUnitPrice = (s) => `${formatMoney(s.priceCents)} por ${s.name.toLowerCase()}`;
const moneyText = (cents) => centsToPlain(cents);
// Una categoría o unidad desactivada se sigue mostrando donde ya está, con la nota.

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
  const moved = Boolean(product?.hasMovements);
  const unitLocked = moved || Boolean(product?.saleUnits.length);
  return [
    {
      name: 'code',
      label: 'Código',
      input: textInput({ maxlength: ITEM_CODE_MAX + 10, spellcheck: 'false', value: product?.code ?? '' }),
      hint: 'Con este código se busca al vender. No se repite.',
      check: codeProblem,
    },
    {
      name: 'name',
      label: 'Nombre',
      input: textInput({ maxlength: ITEM_NAME_MAX + 10, value: product?.name ?? '' }),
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
        ? `No se puede cambiar: el producto ya tiene ${moved ? 'movimientos de inventario' : 'unidades de venta'}.`
        : 'En la que se cuenta la existencia, por ejemplo libra o pastilla.',
      check: (v) => {
        if (!v) return 'Seleccionar la unidad.';
        if (!unitLocked || v === product.unitId) return '';
        return moved ? unitMovedProblem(product.unitName) : unitLockedProblem(product.unitName);
      },
    },
    {
      name: 'costCents',
      label: 'Costo por unidad (L)',
      input: textInput({ inputmode: 'decimal', maxlength: 18, value: product ? moneyText(product.costCents) : '' }),
      hint: 'Lo que cuesta cada unidad al comprarla. Puede ser 0.',
      check: (v) => moneyTextProblem(v, { empty: 'Ingresar el costo. Puede ser 0.' }),
    },
    {
      name: 'priceCents',
      label: 'Precio de venta por unidad (L)',
      input: textInput({ inputmode: 'decimal', maxlength: 18, value: product ? moneyText(product.priceCents) : '' }),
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
export async function openProductForm({ product = null, done }) {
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
  const category = createCategoryFilter({ onChange: () => list.reload({ page: 1 }) });
  const title = h('h1', { tabindex: '-1' }, 'Productos');
  const list = createListScreen({
    listKey: LIST_KEY,
    api: 'products.list',
    loadingText: 'Cargando productos...',
    search: ITEM_SEARCH,
    filters: [category.filter],
    extraArgs: (state) => ({ categoryId: category.categoryId(state) }),
    table,
    empty: emptyContent,
    focusFallback: title,
  });
  category.restore(list.savedFilter('categoryId'));

  function emptyContent({ filtered, clear }) {
    if (filtered) return { message: 'Ningún producto coincide con la búsqueda o los filtros. Probar con otra palabra.', action: clear };
    return {
      message: manage ? 'Todavía no hay productos. Crear el primero con Nuevo producto.' : 'Todavía no hay productos.',
      action: manage ? { label: 'Nuevo producto', onClick: newProduct } : null,
    };
  }

  function table(data) {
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
    return h(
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

  main.replaceChildren(
    h(
      'div',
      { class: 'page-head' },
      title,
      manage ? h('button', { type: 'button', class: 'btn btn-primary', onclick: newProduct }, 'Nuevo producto') : null,
    ),
    list.filtersEl,
    list.results,
  );
  list.showLoading();
  // La lista se pide con el filtro ya puesto en la categoría guardada.
  category.load().then(() => list.reload());
}

function fact(label, value) {
  return [h('dt', {}, label), h('dd', {}, value)];
}

function saleUnitDefs(product, unit = null) {
  const plural = pluralUnit(product.unitName);
  const factorLocked = Boolean(unit && product.hasMovements);
  return [
    {
      name: 'name',
      label: 'Nombre',
      input: textInput({ maxlength: SALE_UNIT_NAME_MAX + 10, value: unit?.name ?? '' }),
      hint: 'Como se dice al vender, por ejemplo Saco de 100 libras o Caja de 30 pastillas.',
      check: saleUnitNameProblem,
    },
    {
      name: 'factor',
      label: `Equivale a, en ${plural}`,
      input: textInput({
        inputmode: 'decimal',
        maxlength: 18,
        value: unit ? quantityToPlain(unit.factorMilli) : '',
        readonly: factorLocked || null,
      }),
      hint: factorLocked
        ? 'No se puede cambiar: el producto ya tiene movimientos de inventario.'
        : product.allowsFraction
          ? `Cuántas ${plural} trae. Admite hasta 3 decimales.`
          : `Cuántas ${plural} trae, en número entero.`,
      check: (v) => {
        const parsed = parseQuantity(v, { allowFraction: product.allowsFraction });
        if (!parsed.ok) return parsed.error;
        if (factorLocked && parsed.value !== unit.factorMilli) return FACTOR_LOCKED;
        return parsed.value === QUANTITY_SCALE ? singleUnitProblem(product.unitName) : '';
      },
    },
    {
      name: 'priceCents',
      label: 'Precio (L)',
      input: textInput({ inputmode: 'decimal', maxlength: 18, value: unit ? moneyText(unit.priceCents) : '' }),
      hint: 'En esta sucursal.',
      check: (v) => moneyTextProblem(v, { empty: 'Ingresar el precio.', zero: ZERO_PRICE }),
    },
  ];
}

// from: lista desde la que se abrió, Productos o Inventario; Volver regresa a ella con su página y filtros (RD-19).
export function renderProduct(main, { user, id, from = 'productos' }) {
  const manage = can(user, 'products.manage');
  const back =
    from === 'inventario' ? { href: '#/inventario', label: 'Volver a Inventario' } : { href: '#/productos', label: 'Volver a Productos' };
  let product = null;
  let stock = null;
  let history = null;
  // Siempre el mismo elemento: restoreRowFocus reconoce la lista por él.
  const unitsList = h('div', { class: 'list-results' });

  async function load() {
    main.replaceChildren(backLink(), loadingState('Cargando el producto...'));
    try {
      [product, stock] = await Promise.all([call('products.get', { id }), call('inventory.get', { id })]);
      history = createHistory({
        user,
        itemId: product.id,
        unitName: product.unitName,
        active: product.active,
        onVoided: (next) => operationSaved(next, 'Operación anulada.'),
      });
      draw();
      history.reload();
    } catch (error) {
      if (error instanceof ApiError && error.code === PRODUCT_NOT_FOUND) {
        main.replaceChildren(
          backLink(),
          h('div', { class: 'page-head' }, h('h1', {}, 'Producto no encontrado')),
          emptyState({ message: error.message, action: h('a', { href: back.href, class: 'btn' }, back.label) }),
        );
        return;
      }
      // Un error de la capa de datos ya quedó en el log.
      if (!(error instanceof ApiError)) reportError(error);
      main.replaceChildren(backLink(), errorState({ retry: load }));
    }
  }

  function backLink() {
    return h('a', { href: back.href, class: 'back-link' }, back.label);
  }

  // Un cambio del producto (activarlo, por ejemplo) cambia lo que muestra la existencia: se vuelve a pedir.
  async function refreshStock() {
    try {
      stock = await call('inventory.get', { id: product.id });
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
    }
  }

  // Un ajuste o una anulación devuelven la existencia nueva; el historial se vuelve a pedir desde la primera página.
  function operationSaved(next, message) {
    attentionChanged();
    stock = next;
    toast(message);
    draw();
    history.reload({ page: 1 });
    setTimeout(() => main.querySelector('#product-stock')?.focus());
  }

  function adjust() {
    openAdjustModal(stock, (next) => operationSaved(next, 'Ajuste registrado.'));
  }

  // La pantalla se dibuja de nuevo al guardar: focus dice qué botón recibe el foco, para no dejarlo en la página.
  async function saved(next, message, focus) {
    product = next;
    // Desactivar o activar el producto cambia lo que cuenta el número del menú.
    attentionChanged();
    toast(message);
    await refreshStock();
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
        stockPanel(stock, { user, onAdjust: adjust }),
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
        history.el,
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
