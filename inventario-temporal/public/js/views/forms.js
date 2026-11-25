import { api, newOperationId } from '../api.js';
import { h } from '../ui/dom.js';
import { applyFieldErrors, field, showServerError, textArea, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { can, session } from '../state.js';
import { parseQuantity } from '../shared/quantity.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { EXPIRY_LABELS } from '../shared/expiry.js';
import { filterCatalog } from '../shared/offline-catalog.js';
import { pendingStockChange } from '../shared/sync-queue.js';
import { OPERATION_DATE_MAX_DAYS, operationDateError } from '../shared/operation-date.js';
import { cachedCatalog, queue, queueItems, refreshCatalog } from '../offline/sync.js';
import { date, qty, today } from './common.js';
import { formatQuantity } from '../shared/format.js';
import { joinNames } from '../shared/text.js';

const SEARCH_LIMIT = 10;

function productOption(p) {
  const stockLabel = p.fromCache ? 'Existencia guardada' : 'Existencia';
  return {
    value: p.id,
    label: p.name,
    detail: `${stockLabel}: ${qty(p.stock, p.unit)}${p.code ? ` · Código ${p.code}` : ''}`,
    product: p,
  };
}

// Sin conexión busca en el catálogo que el navegador guardó la última vez que hubo internet.
function productSearch() {
  return async (q) => {
    try {
      const result = await api('/api/inventory', { query: { branchId: session.branchId, q, pageSize: SEARCH_LIMIT } });
      return result.items.map(productOption);
    } catch (error) {
      if (!error.offline) throw error;
      const catalog = await cachedCatalog(session.branchId);
      if (!catalog) {
        error.searchMessage =
          'Sin conexión, y este equipo no tiene guardados los productos de esta sucursal. Para registrar sin internet, abrir antes esta sucursal con conexión.';
        throw error;
      }
      return filterCatalog(catalog.items, { q })
        .slice(0, SEARCH_LIMIT)
        .map((p) => productOption({ ...p, fromCache: true }));
    }
  };
}

async function saveOffline(modal, { kind, body, product, quantity }) {
  try {
    await queue.add({
      id: body.id,
      kind,
      branchId: body.branchId,
      userId: session.me.user.id,
      body,
      summary: { productName: product.name, unit: product.unit, quantity, userName: session.me.user.fullName },
      recordedAt: new Date().toISOString(),
    });
  } catch {
    modal.setFormError('Sin conexión, y este navegador no permitió guardar la operación. Volver a guardar cuando regrese el internet.');
    return false;
  }
  toast(`${kind === 'entry' ? 'Entrada' : 'Salida'} guardada sin conexión. Se subirá al volver internet.`);
  return true;
}

function productPicker(product, onPick) {
  if (product) return null;
  const select = createSelect({
    placeholder: 'Buscar por nombre o código',
    search: productSearch(),
    onChange: (_, option) => onPick(option.product),
  });
  return select;
}

// Avisa sin bloquear que la fecha de vencimiento ya pasó: puede ser real (devolución, conteo).
function pastExpiryNotice(className, saveText) {
  const notice = h('p', { class: className, role: 'status', hidden: true });
  let picker = null;
  const update = () => {
    const value = picker.value;
    notice.hidden = !(value && !picker.error() && value < today());
    notice.textContent = `La fecha de vencimiento ${value} ya pasó. ${saveText}; revisar que la fecha esté bien.`;
  };
  const attach = (datePicker) => {
    picker = datePicker;
    picker.input.addEventListener('input', update);
    update();
    return picker;
  };
  return { el: notice, update, attach };
}

// Fecha de la operación: viene con hoy y se cambia cuando la entrada o salida fue otro día.
// Se revisa al elegirla o al salir del campo, sin esperar a Guardar.
function operationDateField() {
  const error = () =>
    picker.error() || operationDateError(picker.value, today()) || (picker.value ? '' : 'Elegir la fecha de la operación.');
  const picker = createDatePicker({ label: 'Fecha de la operación', value: today(), today, onChange: () => shown.setError(error()) });
  const shown = field({
    label: 'Fecha de la operación',
    control: picker,
    hint: `Cambiarla solo si fue otro día, hasta ${OPERATION_DATE_MAX_DAYS} días atrás.`,
  });
  return {
    field: shown,
    error,
    // Hoy se manda vacío: el servidor usa la hora en que se registra. Si el modal sigue abierto
    // después de medianoche, la fecha que muestra el campo ya no es hoy y se manda.
    value: () => (picker.value === today() ? null : picker.value),
  };
}

export function openEntryModal({ product = null, onDone }) {
  const operationId = newOperationId();
  let selected = product;
  // El costo viene con el precio de costo del producto; si se cambia a mano, elegir otro producto no lo pisa.
  let costEdited = false;
  const picker = productPicker(product, (p) => {
    selected = p;
    updateUnit();
    // El catálogo guardado para trabajar sin conexión no trae precios: ahí el costo queda como está.
    if (!costEdited && !p.fromCache) cost.value = centsToPlain(p.costCents);
  });
  const quantity = textInput({ inputmode: 'decimal', maxlength: 16 });
  const lot = textInput({ maxlength: 40 });
  const past = pastExpiryNotice('form-notice span-2', 'La entrada se puede guardar');
  const expires = past.attach(createDatePicker({ label: 'Fecha de vencimiento', today, onChange: () => past.update() }));
  const cost = textInput({ value: centsToPlain(product?.costCents), inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  cost.addEventListener('input', () => {
    costEdited = true;
  });
  const reason = createSelect({ options: session.me.entryReasons.map((r) => ({ value: r, label: r })), value: 'Compra' });
  const date = operationDateField();
  const note = textArea({ maxlength: 300 });
  const fields = {
    productId: picker ? field({ label: 'Producto', control: picker, span2: true }) : null,
    quantity: field({ label: 'Cantidad', control: quantity }),
    reason: field({ label: 'Motivo', control: reason }),
    lotCode: field({ label: 'Lote', control: lot, hint: 'Opcional. El número que trae la caja o el frasco.' }),
    expiresOn: field({ label: 'Fecha de vencimiento', control: expires }),
    unitCost: field({
      label: 'Precio de costo',
      control: cost,
      hint: 'Por unidad, en lempiras. Viene con el precio de costo del producto; cambiarlo si esta compra costó distinto.',
    }),
    operationDate: date.field,
    note: field({ label: 'Nota', control: note, span2: true }),
  };
  if (!fields.productId) delete fields.productId;

  function updateUnit() {
    const unit = selected?.unit;
    fields.quantity.el.querySelector('.field-label').textContent = unit ? `Cantidad (${unit})` : 'Cantidad';
    fields.expiresOn.el.querySelector('.field-label').textContent = selected?.tracksExpiry
      ? 'Fecha de vencimiento'
      : 'Fecha de vencimiento (opcional)';
  }
  updateUnit();

  openModal({
    title: product ? `Registrar entrada: ${product.name}` : 'Registrar entrada',
    size: 'lg',
    submitLabel: 'Guardar entrada',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
      past.el,
    ),
    onSubmit: async (modal) => {
      const errors = {};
      if (!selected) errors.productId = 'Seleccionar un producto.';
      const q = parseQuantity(quantity.value, { allowFraction: selected?.allowsFraction ?? true });
      if (!q.ok) errors.quantity = q.error;
      if (expires.error()) errors.expiresOn = expires.error();
      else if (selected?.tracksExpiry && !expires.value) errors.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
      const c = parseMoney(cost.value, { required: false });
      if (!c.ok) errors.unitCost = c.error;
      if (date.error()) errors.operationDate = date.error();
      if (applyFieldErrors(fields, errors)) return false;
      const body = {
        id: operationId,
        branchId: session.branchId,
        productId: selected.id,
        quantity: quantity.value,
        lotCode: lot.value,
        expiresOn: expires.value || null,
        unitCost: cost.value,
        reason: reason.value,
        note: note.value,
        operationDate: date.value(),
      };
      try {
        await api('/api/operations/entry', { method: 'POST', body });
      } catch (error) {
        if (!error.offline) return showServerError(modal, fields, error);
        if (!(await saveOffline(modal, { kind: 'entry', body, product: selected, quantity: q.value }))) return false;
        onDone?.();
        return;
      }
      toast(`Entrada guardada: ${qty(q.value, selected.unit)} de ${selected.name}.`);
      refreshCatalog(session.branchId);
      onDone?.();
    },
  });
}

export function openOutputModal({ product = null, onDone }) {
  const operationId = newOperationId();
  let selected = product;
  const stockInfo = h('p', { class: 'field-hint', 'aria-live': 'polite' });
  const expiredNotice = h('p', { class: 'form-notice span-2', role: 'status', hidden: true });
  const overNotice = h('p', { class: 'form-notice span-2', role: 'status', hidden: true });
  // Con el catálogo guardado la existencia puede estar desactualizada: se avisa y el servidor decide al subirla.
  let cachedAvailable = null;
  const picker = productPicker(product, (p) => {
    selected = p;
    describeStock();
  });
  const quantity = textInput({ inputmode: 'decimal', maxlength: 16 });
  quantity.addEventListener('input', warnIfOver);
  const reason = createSelect({ options: session.me.outputReasons.map((r) => ({ value: r, label: r })), value: 'Venta' });
  const date = operationDateField();
  const note = textArea({ maxlength: 300 });
  const fields = {
    productId: picker ? field({ label: 'Producto', control: picker, span2: true }) : null,
    quantity: field({ label: 'Cantidad', control: quantity }),
    reason: field({ label: 'Motivo', control: reason }),
    operationDate: date.field,
    note: field({ label: 'Nota', control: note, span2: true }),
  };
  if (!fields.productId) delete fields.productId;
  fields.quantity.el.insertBefore(stockInfo, fields.quantity.el.querySelector('.field-error'));

  function warnIfOver() {
    const q = parseQuantity(quantity.value, { allowFraction: selected?.allowsFraction ?? true });
    overNotice.hidden = !(cachedAvailable !== null && q.ok && q.value > cachedAvailable);
    if (!overNotice.hidden) {
      overNotice.textContent = `La cantidad supera lo disponible según lo guardado en este equipo (${qty(cachedAvailable, selected.unit)}). La salida se puede guardar; al subirla, el servidor revisa la existencia real.`;
    }
  }

  async function describeStock() {
    if (!selected) return;
    fields.quantity.el.querySelector('.field-label').textContent = `Cantidad (${selected.unit})`;
    cachedAvailable = null;
    if (selected.fromCache) {
      const current = selected;
      const change = pendingStockChange(await queueItems(), { productId: current.id, branchId: session.branchId });
      if (selected !== current) return;
      cachedAvailable = current.stock + change;
      stockInfo.textContent = `Disponible según lo guardado en este equipo: ${qty(cachedAvailable, current.unit)}`;
    } else {
      stockInfo.textContent = `Disponible: ${qty(selected.stock, selected.unit)}`;
    }
    warnIfOver();
    expiredNotice.hidden = true;
    if (selected.expiryStatus === 'expired') {
      expiredNotice.textContent = `El lote que sale primero está ${EXPIRY_LABELS.expired.toLowerCase()} (${selected.nextExpiry}). La salida se puede guardar; revisar el producto antes de entregarlo.`;
      expiredNotice.hidden = false;
    }
  }
  describeStock();

  openModal({
    title: product ? `Registrar salida: ${product.name}` : 'Registrar salida',
    size: 'md',
    submitLabel: 'Guardar salida',
    body: h(
      'div',
      { class: 'form-grid' },
      expiredNotice,
      Object.values(fields).map((f) => f.el),
      overNotice,
    ),
    onSubmit: async (modal) => {
      const errors = {};
      if (!selected) errors.productId = 'Seleccionar un producto.';
      const q = parseQuantity(quantity.value, { allowFraction: selected?.allowsFraction ?? true });
      if (!q.ok) errors.quantity = q.error;
      else if (selected && !selected.fromCache && q.value > selected.stock)
        errors.quantity = `No hay suficiente existencia. Disponible: ${qty(selected.stock, selected.unit)}.`;
      if (date.error()) errors.operationDate = date.error();
      if (applyFieldErrors(fields, errors)) return false;
      const body = {
        id: operationId,
        branchId: session.branchId,
        productId: selected.id,
        quantity: quantity.value,
        reason: reason.value,
        note: note.value,
        operationDate: date.value(),
      };
      let result;
      try {
        result = await api('/api/operations/output', { method: 'POST', body });
      } catch (error) {
        if (!error.offline) return showServerError(modal, fields, error);
        if (!(await saveOffline(modal, { kind: 'output', body, product: selected, quantity: q.value }))) return false;
        onDone?.();
        return;
      }
      refreshCatalog(session.branchId);
      toast(
        result.usedExpired
          ? `Salida guardada. Incluye producto vencido de ${selected.name}.`
          : `Salida guardada: ${qty(q.value, selected.unit)} de ${selected.name}.`,
      );
      onDone?.();
    },
  });
}

// Por qué no se puede copiar a una sucursal: el mismo producto o uno con el mismo código, y si está desactivado.
function existingNote({ name, sameName, active }) {
  const note = sameName ? 'Ya lo tiene' : `Ya tiene ${name} con el mismo código`;
  return active ? `${note}.` : `${note}, desactivado.`;
}

// Una fila por sucursal con su casilla y la cantidad con la que empieza. Las que ya tienen el producto
// (`existing`) se muestran sin casilla. `fields` va junto a los demás campos para mostrar los errores.
function branchQuantityPicker({ rows, legend, hint }) {
  const fields = {};
  const picks = [];
  const groupError = h('p', { class: 'field-error', 'aria-live': 'polite' });
  const list = rows.map((row) => {
    if (row.existing) {
      return h(
        'li',
        { class: 'branch-row' },
        h('span', { class: 'branch-row-name' }, row.branchName),
        h('span', { class: 'branch-row-note' }, existingNote(row.existing)),
      );
    }
    const input = textInput({ inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
    const quantity = field({ label: `Cantidad en ${row.branchName}`, control: input });
    quantity.el.querySelector('.field-label').classList.add('visually-hidden');
    const check = createCheckbox({
      label: row.branchName,
      checked: true,
      onChange: (on) => {
        input.disabled = !on;
        if (on) groupError.textContent = '';
        else {
          input.value = '';
          quantity.setError('');
        }
      },
    });
    fields[`quantity:${row.branchId}`] = quantity;
    picks.push({ ...row, check, input });
    return h('li', { class: 'branch-row' }, check.el, quantity.el);
  });
  // El error del grupo va arriba de la lista: el foco cae en la primera casilla y así se lee sin desplazar.
  // El rótulo de la columna es solo visual; cada campo ya tiene su etiqueta "Cantidad en ...".
  const el = h(
    'fieldset',
    { class: 'branch-picker span-2' },
    h('legend', { class: 'field-label' }, legend),
    hint ? h('p', { class: 'field-hint' }, hint) : null,
    groupError,
    picks.length
      ? h('div', { class: 'branch-row branch-rows-head', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Cantidad inicial'))
      : null,
    h('ul', { class: 'branch-rows' }, list),
  );
  fields.branches = {
    el,
    setError(message) {
      groupError.textContent = message ?? '';
    },
  };
  return {
    el,
    fields,
    selected: () =>
      picks.filter((p) => p.check.checked).map((p) => ({ branchId: p.branchId, branchName: p.branchName, quantity: p.input.value.trim() })),
    // Revisa las cantidades de las sucursales marcadas y devuelve los errores por campo.
    validate(allowFraction) {
      const errors = {};
      const selected = this.selected();
      if (!selected.length) errors.branches = 'Seleccionar al menos una sucursal.';
      for (const s of selected) {
        if (!s.quantity) continue;
        const q = parseQuantity(s.quantity, { allowFraction });
        if (!q.ok) errors[`quantity:${s.branchId}`] = q.error;
      }
      return errors;
    },
  };
}

// Después de crear o copiar en varias sucursales: el aviso nombra dónde quedó. Si una es la elegida
// arriba, se abre ahí; si no, el aviso dice cómo verlo.
function announceCreated(items, productName, verb, onDone) {
  for (const item of items) refreshCatalog(item.branchId);
  const names = joinNames(items.map((i) => i.branchName));
  const here = items.find((i) => i.branchId === session.branchId);
  if (here) {
    toast(`Producto ${verb} en ${names}: ${productName}.`);
    onDone?.(here.id);
  } else {
    toast(`Producto ${verb} en ${names}: ${productName}. Para verlo, cambiar la sucursal de arriba.`);
  }
}

// Al crear se puede escribir la existencia con la que empieza: el servidor la guarda como una entrada
// de Inventario inicial. El administrador y el superadmin marcan en qué sucursales se crea, con la
// cantidad de cada una; el cajero lo crea en la suya.
export function openProductModal({ product = null, onDone }) {
  const editing = Boolean(product);
  const picker =
    !editing && can('branches.all')
      ? branchQuantityPicker({
          rows: session.me.branches.map((b) => ({ branchId: b.id, branchName: b.name })),
          legend: 'Sucursales donde se crea',
          hint: 'La cantidad es la existencia con la que empieza en cada sucursal y se guarda como entrada de Inventario inicial.',
        })
      : null;
  // Los ids se generan una vez: reintentar después de una respuesta perdida no duplica. Con varias
  // sucursales va uno por sucursal.
  const branchIds = picker ? new Map(session.me.branches.map((b) => [b.id, newOperationId()])) : null;
  const newId = editing || picker ? null : newOperationId();
  const name = textInput({ value: product?.name, maxlength: 120 });
  const code = textInput({ value: product?.code, maxlength: 40, placeholder: 'Opcional' });
  // Una categoría o unidad desactivada se sigue mostrando en el producto que ya la tiene.
  const categoryOptions = session.me.categories.filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }));
  if (product?.categoryId && !categoryOptions.some((o) => o.value === product.categoryId)) {
    categoryOptions.push({ value: product.categoryId, label: `${product.categoryName} (desactivada)` });
  }
  const category = createSelect({ options: categoryOptions, value: product?.categoryId ?? null });
  const unitOptions = session.me.units.map((u) => ({ value: u, label: u }));
  if (product?.unit && !session.me.units.includes(product.unit))
    unitOptions.push({ value: product.unit, label: `${product.unit} (desactivada)` });
  const unit = createSelect({ options: unitOptions, value: product?.unit ?? 'unidad' });
  const cost = textInput({ value: centsToPlain(product?.costCents), inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  const price = textInput({ value: centsToPlain(product?.salePriceCents), inputmode: 'decimal', maxlength: 16 });
  const quantity = editing || picker ? null : textInput({ inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  const past = pastExpiryNotice('form-notice span-2', 'El producto se puede guardar');
  const expires = editing ? null : past.attach(createDatePicker({ label: 'Fecha de vencimiento', today, onChange: () => past.update() }));
  const fraction = createCheckbox({ label: 'Se vende por fracción (libras, pastillas sueltas)', checked: product?.allowsFraction });
  const expiry = createCheckbox({
    label: 'Tiene fecha de vencimiento',
    checked: product?.tracksExpiry,
    onChange: () => updateExpiryLabel(),
  });
  const active = editing ? createCheckbox({ label: 'Producto activo', checked: product.active }) : null;
  const fields = {
    name: field({ label: 'Nombre del producto', control: name }),
    code: field({ label: 'Código del producto', control: code }),
    categoryId: field({ label: 'Categoría', control: category }),
    unit: field({ label: 'Unidad de medida', control: unit }),
    cost: field({ label: 'Precio de costo', control: cost, hint: 'En lempiras, por unidad.' }),
    salePrice: field({
      label: 'Precio de venta',
      control: price,
      hint: editing && product.salePriceCents !== null ? 'En lempiras.' : 'En lempiras. Hace falta si se escribe el precio de costo.',
    }),
    quantity: quantity
      ? field({
          label: 'Cantidad',
          control: quantity,
          hint: 'Existencia con la que empieza. Se guarda como entrada de Inventario inicial.',
        })
      : null,
    expiresOn: expires
      ? field({ label: 'Fecha de vencimiento', control: expires, hint: picker ? 'La misma en las sucursales con cantidad.' : undefined })
      : null,
  };
  for (const key of Object.keys(fields)) if (!fields[key]) delete fields[key];
  const allFields = picker ? { ...fields, ...picker.fields } : fields;

  function updateExpiryLabel() {
    if (!fields.expiresOn) return;
    fields.expiresOn.el.querySelector('.field-label').textContent = expiry.checked
      ? 'Fecha de vencimiento'
      : 'Fecha de vencimiento (opcional)';
  }
  updateExpiryLabel();

  openModal({
    title: editing ? `Editar producto: ${product.name}` : 'Nuevo producto',
    size: 'lg',
    submitLabel: editing ? 'Guardar cambios' : 'Crear producto',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields)
        .filter((f) => f !== fields.expiresOn)
        .map((f) => f.el),
      picker?.el,
      fields.expiresOn?.el,
      past.el,
      h('div', { class: 'span-2' }, fraction.el),
      h('div', { class: 'span-2' }, expiry.el),
      active
        ? h(
            'div',
            { class: 'span-2' },
            active.el,
            h(
              'p',
              { class: 'field-hint' },
              'Un producto inactivo deja de aparecer en las búsquedas de esta sucursal; su historial se conserva.',
            ),
          )
        : null,
    ),
    onSubmit: async (modal) => {
      const errors = picker ? picker.validate(fraction.checked) : {};
      if (!name.value.trim()) errors.name = 'Ingresar el nombre del producto.';
      if (!category.value) errors.categoryId = 'Seleccionar una categoría.';
      const p = parseMoney(price.value, { required: false });
      if (!p.ok) errors.salePrice = p.error;
      const c = parseMoney(cost.value, { required: false });
      if (!c.ok) errors.cost = c.error;
      if (c.ok && c.value !== null && p.ok && p.value === null) errors.salePrice = 'Ingresar el precio de venta para guardar el costo.';
      if (editing && p.ok && p.value === null && product.salePriceCents !== null) {
        errors.salePrice = 'El precio de venta no se puede dejar vacío. Escribir el precio.';
      }
      const hasQuantity = picker ? picker.selected().some((b) => b.quantity) : Boolean(quantity?.value.trim());
      if (quantity && hasQuantity) {
        const q = parseQuantity(quantity.value, { allowFraction: fraction.checked });
        if (!q.ok) errors.quantity = q.error;
      }
      if (expires) {
        if (expires.error()) errors.expiresOn = expires.error();
        else if (expires.value && !hasQuantity) {
          errors.expiresOn = picker
            ? 'La fecha de vencimiento se guarda con la cantidad: ingresar la cantidad de alguna sucursal o dejar la fecha vacía.'
            : 'La fecha de vencimiento se guarda con la cantidad: ingresar la cantidad o dejar la fecha vacía.';
        } else if (hasQuantity && expiry.checked && !expires.value) {
          errors.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
        }
      }
      if (applyFieldErrors(allFields, errors)) return false;
      const body = {
        id: newId ?? undefined,
        branchId: session.branchId,
        name: name.value,
        code: code.value,
        categoryId: category.value,
        unit: unit.value,
        salePrice: price.value,
        cost: cost.value,
        allowsFraction: fraction.checked,
        tracksExpiry: expiry.checked,
        active: active ? active.checked : true,
      };
      if (!editing) {
        body.expiresOn = expires.value || null;
        if (picker) {
          delete body.branchId;
          body.branches = picker.selected().map((b) => ({ branchId: b.branchId, id: branchIds.get(b.branchId), quantity: b.quantity }));
        } else body.quantity = quantity.value;
      }
      let result;
      try {
        if (editing) await api(`/api/products/${product.id}`, { method: 'PUT', body });
        else result = await api('/api/products', { method: 'POST', body });
      } catch (error) {
        return showServerError(modal, allFields, error);
      }
      if (editing) {
        toast('Producto actualizado.');
        return onDone?.(product.id);
      }
      if (picker) return announceCreated(result.items, name.value.trim(), 'creado', onDone);
      refreshCatalog(session.branchId);
      toast(`Producto creado: ${name.value.trim()}.`);
      onDone?.(result.id);
    },
  });
}

// Con más sucursales la lista pasa de 6 campos y el modal es grande (RD-16).
const COPY_MD_MAX_BRANCHES = 5;

// Copia un producto a las sucursales que todavía no lo tienen, con la cantidad con la que empieza en cada una.
export function openCopyProductModal({ product, targets, onDone }) {
  const branchIds = new Map(targets.map((t) => [t.branchId, newOperationId()]));
  const picker = branchQuantityPicker({
    rows: targets,
    legend: 'Sucursales donde se copia',
    hint: `La cantidad (${product.unit}) es la existencia con la que empieza en cada sucursal y se guarda como entrada de Inventario inicial.`,
  });
  const past = pastExpiryNotice('form-notice', 'El producto se puede copiar');
  const expires = past.attach(createDatePicker({ label: 'Fecha de vencimiento', today, onChange: () => past.update() }));
  const fields = {
    expiresOn: field({
      label: product.tracksExpiry ? 'Fecha de vencimiento' : 'Fecha de vencimiento (opcional)',
      control: expires,
      hint: 'La misma en las sucursales con cantidad.',
    }),
    ...picker.fields,
  };
  openModal({
    title: `Copiar a otras sucursales: ${product.name}`,
    size: targets.filter((t) => !t.existing).length > COPY_MD_MAX_BRANCHES ? 'lg' : 'md',
    submitLabel: 'Copiar producto',
    busyLabel: 'Copiando...',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        'Se crea con el mismo código, categoría, unidad, precio de venta y costo. Después se cambia en cada sucursal si hace falta.',
      ),
      picker.el,
      fields.expiresOn.el,
      past.el,
    ),
    onSubmit: async (modal) => {
      const errors = picker.validate(product.allowsFraction);
      const hasQuantity = picker.selected().some((b) => b.quantity);
      if (expires.error()) errors.expiresOn = expires.error();
      else if (expires.value && !hasQuantity) {
        errors.expiresOn =
          'La fecha de vencimiento se guarda con la cantidad: ingresar la cantidad de alguna sucursal o dejar la fecha vacía.';
      } else if (hasQuantity && product.tracksExpiry && !expires.value) {
        errors.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
      }
      if (applyFieldErrors(fields, errors)) return false;
      let result;
      try {
        result = await api(`/api/products/${product.id}/copy`, {
          method: 'POST',
          body: {
            branchId: session.branchId,
            expiresOn: expires.value || null,
            branches: picker.selected().map((b) => ({ branchId: b.branchId, id: branchIds.get(b.branchId), quantity: b.quantity })),
          },
        });
      } catch (error) {
        if (error.offline) {
          modal.setFormError('Copiar necesita conexión. Volver a intentar cuando regrese el internet.');
          return false;
        }
        return showServerError(modal, fields, error);
      }
      announceCreated(result.items, product.name, 'copiado', null);
      onDone?.();
    },
  });
}

// La corrección anula el registro original y guarda el corregido con la misma fecha; ambos quedan visibles.
export function openCorrectionModal({ operation, onDone }) {
  const correctionId = newOperationId();
  const voidId = newOperationId();
  const isEntry = operation.kind === 'entry';
  const quantity = textInput({
    value: formatQuantity(Math.abs(operation.quantity)).replaceAll(',', ''),
    inputmode: 'decimal',
    maxlength: 16,
  });
  const cost = isEntry
    ? textInput({ value: centsToPlain(operation.unitCostCents), inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' })
    : null;
  const reasons = isEntry ? session.me.entryReasons : session.me.outputReasons;
  const reason = createSelect({ options: reasons.map((r) => ({ value: r, label: r })), value: operation.reason });
  const note = textArea({ maxlength: 300 });
  note.value = operation.note ?? '';
  note.classList.add('input-short');
  note.rows = 2;
  const correctionReason = textArea({ maxlength: 300 });
  // En el teléfono, Cantidad y Precio de costo quedan lado a lado para que Guardar se vea sin desplazar tanto.
  const half = cost ? 'field-half' : '';
  const fields = {
    quantity: field({ label: `Cantidad (${operation.unit})`, control: quantity, className: half }),
    unitCost: cost ? field({ label: 'Precio de costo', control: cost, hint: 'Por unidad, en lempiras.', className: half }) : null,
    reason: field({ label: isEntry ? 'Motivo de la entrada' : 'Motivo de la salida', control: reason, span2: Boolean(cost) }),
    note: field({ label: 'Nota', control: note, span2: true }),
    correctionReason: field({ label: 'Por qué se corrige', control: correctionReason, span2: true }),
  };
  if (!fields.unitCost) delete fields.unitCost;
  const kindText = isEntry ? 'entrada' : 'salida';
  const lotText = operation.lots === 'Sin lote' ? 'sin lote' : `${operation.lotCount > 1 ? 'lotes' : 'lote'} ${operation.lots}`;
  openModal({
    title: `Corregir ${kindText}: ${operation.productName}`,
    size: 'md',
    submitLabel: 'Guardar corrección',
    body: h(
      'div',
      { class: 'form-grid form-grid-pairs' },
      h(
        'p',
        { class: 'span-2' },
        `La ${kindText} del ${date(operation.occurredAt)} por ${qty(Math.abs(operation.quantity), operation.unit)}, ${lotText}, queda anulada y se registra la corregida con la misma fecha. Las dos se ven en Movimientos.`,
      ),
      Object.values(fields).map((f) => f.el),
    ),
    onSubmit: async (modal) => {
      const errors = {};
      const q = parseQuantity(quantity.value, { allowFraction: operation.allowsFraction ?? true });
      if (!q.ok) errors.quantity = q.error;
      if (cost) {
        const c = parseMoney(cost.value, { required: false });
        if (!c.ok) errors.unitCost = c.error;
      }
      if (!correctionReason.value.trim()) errors.correctionReason = 'Escribir por qué se corrige.';
      if (applyFieldErrors(fields, errors)) return false;
      const body = {
        id: correctionId,
        voidId,
        quantity: quantity.value,
        unitCost: cost?.value ?? null,
        reason: reason.value,
        note: note.value,
        correctionReason: correctionReason.value,
      };
      let result;
      try {
        result = await api(`/api/operations/${operation.id}/correct`, { method: 'POST', body });
      } catch (error) {
        if (error.offline) {
          modal.setFormError('Corregir necesita conexión. Volver a intentar cuando regrese el internet.');
          return false;
        }
        return showServerError(modal, fields, error);
      }
      refreshCatalog(session.branchId);
      if (result.duplicate) toast('La corrección ya estaba guardada.');
      else if (result.usedExpired) toast(`Corrección guardada. La salida incluye producto vencido de ${operation.productName}.`);
      else toast(`Corrección guardada: ${qty(q.value, operation.unit)} de ${operation.productName}.`);
      onDone?.();
    },
  });
}

export function openVoidModal({ operation, onDone }) {
  const voidId = newOperationId();
  const reason = textArea({ maxlength: 300 });
  const fields = { reason: field({ label: 'Motivo de la anulación', control: reason }) };
  const kind = operation.kind === 'entry' ? 'la entrada' : 'la salida';
  openModal({
    title: 'Anular operación',
    size: 'sm',
    danger: true,
    submitLabel: 'Anular',
    busyLabel: 'Anulando...',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        `Se anulará ${kind} de ${qty(Math.abs(operation.quantity), operation.unit)} de ${operation.productName}. La existencia vuelve a como estaba y el registro queda visible como anulado.`,
      ),
      fields.reason.el,
    ),
    onSubmit: async (modal) => {
      if (!reason.value.trim()) {
        applyFieldErrors(fields, { reason: 'Ingresar el motivo de la anulación.' });
        return false;
      }
      try {
        await api(`/api/operations/${operation.id}/void`, { method: 'POST', body: { id: voidId, reason: reason.value } });
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast('Operación anulada.');
      onDone?.();
    },
  });
}

// Corrige el lote o la fecha escritos al registrar la entrada; la existencia del lote no cambia.
export function openBatchModal({ product, batch, onDone }) {
  const lot = textInput({ value: batch.lotCode, maxlength: 40 });
  const past = pastExpiryNotice('form-notice', 'Se puede guardar');
  const expires = past.attach(
    createDatePicker({ label: 'Fecha de vencimiento', value: batch.expiresOn, today, onChange: () => past.update() }),
  );
  const reason = textArea({ maxlength: 300 });
  const fields = {
    lotCode: field({ label: 'Lote', control: lot, hint: 'Opcional. El número que trae la caja o el frasco.' }),
    expiresOn: field({
      label: product.tracksExpiry ? 'Fecha de vencimiento' : 'Fecha de vencimiento (opcional)',
      control: expires,
    }),
    reason: field({
      label: 'Motivo de la corrección',
      control: reason,
      hint: 'Por ejemplo: la fecha se escribió mal al registrar la entrada.',
    }),
  };
  openModal({
    title: `Corregir lote: ${product.name}`,
    size: 'md',
    submitLabel: 'Guardar cambios',
    body: h(
      'div',
      { class: 'stack' },
      h('p', {}, `Existencia del lote: ${qty(batch.stock, product.unit)}. Corregir el lote o la fecha no cambia la existencia.`),
      fields.lotCode.el,
      fields.expiresOn.el,
      past.el,
      fields.reason.el,
    ),
    onSubmit: async (modal) => {
      const errors = {};
      if (expires.error()) errors.expiresOn = expires.error();
      else if (product.tracksExpiry && !expires.value) errors.expiresOn = 'Este producto vence: seleccionar la fecha de vencimiento.';
      if (!reason.value.trim()) errors.reason = 'Ingresar el motivo de la corrección.';
      if (applyFieldErrors(fields, errors)) return false;
      let result;
      try {
        result = await api(`/api/batches/${batch.id}`, {
          method: 'PUT',
          body: { branchId: session.branchId, lotCode: lot.value, expiresOn: expires.value || null, reason: reason.value },
        });
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast(result.changed ? 'Lote corregido.' : 'El lote ya tenía esos datos.');
      if (result.changed) refreshCatalog(session.branchId);
      onDone?.();
    },
  });
}
