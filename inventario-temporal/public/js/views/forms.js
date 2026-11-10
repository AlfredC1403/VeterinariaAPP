import { api, newOperationId } from '../api.js';
import { h } from '../ui/dom.js';
import { applyFieldErrors, field, showServerError, textArea, textInput } from '../ui/field.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { createCheckbox } from '../ui/checkbox.js';
import { openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { session } from '../state.js';
import { parseQuantity } from '../shared/quantity.js';
import { centsToPlain, parseMoney } from '../shared/money.js';
import { EXPIRY_LABELS } from '../shared/expiry.js';
import { filterCatalog } from '../shared/offline-catalog.js';
import { pendingStockChange } from '../shared/sync-queue.js';
import { cachedCatalog, queue, queueItems, refreshCatalog } from '../offline/sync.js';
import { money, qty, today } from './common.js';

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

export function openEntryModal({ product = null, onDone }) {
  const operationId = newOperationId();
  let selected = product;
  const picker = productPicker(product, (p) => {
    selected = p;
    updateUnit();
  });
  const quantity = textInput({ inputmode: 'decimal', maxlength: 16 });
  const lot = textInput({ maxlength: 40 });
  const pastNotice = h('p', { class: 'form-notice span-2', role: 'status', hidden: true });
  // Avisa sin bloquear: una entrada vencida puede ser real (devolución, conteo).
  const warnIfPast = () => {
    const value = expires.value;
    pastNotice.hidden = !(value && !expires.error() && value < today());
    pastNotice.textContent = `La fecha de vencimiento ${value} ya pasó. La entrada se puede guardar; revisar que la fecha esté bien.`;
  };
  const expires = createDatePicker({ today: today(), onChange: warnIfPast });
  expires.input.addEventListener('input', warnIfPast);
  const cost = textInput({ inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  const reason = createSelect({ options: session.me.entryReasons.map((r) => ({ value: r, label: r })), value: 'Compra' });
  const note = textArea({ maxlength: 300 });
  const fields = {
    productId: picker ? field({ label: 'Producto', control: picker, span2: true }) : null,
    quantity: field({ label: 'Cantidad', control: quantity }),
    reason: field({ label: 'Motivo', control: reason }),
    lotCode: field({ label: 'Lote', control: lot, hint: 'Opcional. El número que trae la caja o el frasco.' }),
    expiresOn: field({ label: 'Fecha de vencimiento', control: expires }),
    unitCost: field({ label: 'Costo por unidad', control: cost, hint: 'En lempiras, por ejemplo 125.50.' }),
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
    size: product ? 'md' : 'lg',
    submitLabel: 'Guardar entrada',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
      pastNotice,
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
  const note = textArea({ maxlength: 300 });
  const fields = {
    productId: picker ? field({ label: 'Producto', control: picker, span2: true }) : null,
    quantity: field({ label: 'Cantidad', control: quantity }),
    reason: field({ label: 'Motivo', control: reason }),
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
      if (applyFieldErrors(fields, errors)) return false;
      const body = {
        id: operationId,
        branchId: session.branchId,
        productId: selected.id,
        quantity: quantity.value,
        reason: reason.value,
        note: note.value,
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

export function openProductModal({ product = null, onDone }) {
  const editing = Boolean(product);
  const newId = editing ? null : newOperationId();
  const name = textInput({ value: product?.name, maxlength: 120 });
  const code = textInput({ value: product?.code, maxlength: 40, placeholder: 'Opcional' });
  const category = createSelect({
    options: session.me.categories.map((c) => ({ value: c.id, label: c.name })),
    value: product?.categoryId ?? null,
  });
  const unit = createSelect({ options: session.me.units.map((u) => ({ value: u, label: u })), value: product?.unit ?? 'unidad' });
  const price = textInput({ value: centsToPlain(product?.salePriceCents), inputmode: 'decimal', maxlength: 16 });
  const cost = textInput({ value: centsToPlain(product?.costCents), inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  const fraction = createCheckbox({ label: 'Se vende por fracción (libras, pastillas sueltas)', checked: product?.allowsFraction });
  const expiry = createCheckbox({ label: 'Tiene fecha de vencimiento', checked: product?.tracksExpiry });
  const active = editing ? createCheckbox({ label: 'Producto activo', checked: product.active }) : null;
  const fields = {
    name: field({ label: 'Nombre', control: name, span2: true }),
    code: field({ label: 'Código', control: code }),
    categoryId: field({ label: 'Categoría', control: category }),
    unit: field({ label: 'Unidad de medida', control: unit }),
    salePrice: field({
      label: 'Precio de venta en esta sucursal',
      control: price,
      hint: editing && product.salePriceCents !== null ? 'En lempiras.' : 'En lempiras. Opcional.',
    }),
    cost: field({ label: 'Costo en esta sucursal', control: cost }),
  };
  openModal({
    title: editing ? `Editar producto: ${product.name}` : 'Nuevo producto',
    size: 'lg',
    submitLabel: editing ? 'Guardar cambios' : 'Crear producto',
    body: h(
      'div',
      { class: 'form-grid' },
      Object.values(fields).map((f) => f.el),
      h('div', { class: 'span-2' }, fraction.el),
      h('div', { class: 'span-2' }, expiry.el),
      active
        ? h(
            'div',
            { class: 'span-2' },
            active.el,
            h('p', { class: 'field-hint' }, 'Un producto inactivo no aparece en las búsquedas; su historial se conserva.'),
          )
        : null,
    ),
    onSubmit: async (modal) => {
      const errors = {};
      if (!name.value.trim()) errors.name = 'Ingresar el nombre del producto.';
      if (!category.value) errors.categoryId = 'Seleccionar una categoría.';
      const p = parseMoney(price.value, { required: false });
      if (!p.ok) errors.salePrice = p.error;
      const c = parseMoney(cost.value, { required: false });
      if (!c.ok) errors.cost = c.error;
      if (c.ok && c.value !== null && p.ok && p.value === null) errors.salePrice = 'Ingresar el precio de venta para guardar el costo.';
      if (editing && p.ok && p.value === null && product.salePriceCents !== null) {
        errors.salePrice = 'El precio de venta no se puede dejar vacío. Escribir el precio de esta sucursal.';
      }
      if (applyFieldErrors(fields, errors)) return false;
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
      let id = product?.id;
      try {
        if (editing) await api(`/api/products/${product.id}`, { method: 'PUT', body });
        else id = (await api('/api/products', { method: 'POST', body })).id;
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast(editing ? 'Producto actualizado.' : `Producto creado: ${name.value.trim()}.`);
      onDone?.(id);
    },
  });
}

export function openPriceModal({ product, onDone }) {
  const price = textInput({ value: centsToPlain(product.salePriceCents), inputmode: 'decimal', maxlength: 16 });
  const cost = textInput({ value: centsToPlain(product.costCents), inputmode: 'decimal', maxlength: 16, placeholder: 'Opcional' });
  const fields = {
    salePrice: field({ label: 'Precio de venta', control: price, hint: `Actual: ${money(product.salePriceCents)}` }),
    cost: field({ label: 'Costo', control: cost, hint: `Actual: ${money(product.costCents)}` }),
  };
  openModal({
    title: `Cambiar precio: ${product.name}`,
    size: 'sm',
    submitLabel: 'Guardar precio',
    body: h('div', { class: 'stack' }, fields.salePrice.el, fields.cost.el),
    onSubmit: async (modal) => {
      const errors = {};
      const p = parseMoney(price.value);
      if (!p.ok) errors.salePrice = p.error;
      const c = parseMoney(cost.value, { required: false });
      if (!c.ok) errors.cost = c.error;
      if (applyFieldErrors(fields, errors)) return false;
      try {
        await api(`/api/products/${product.id}/price`, {
          method: 'PUT',
          body: { branchId: session.branchId, salePrice: price.value, cost: cost.value },
        });
      } catch (error) {
        return showServerError(modal, fields, error);
      }
      toast('Precio guardado.');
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
