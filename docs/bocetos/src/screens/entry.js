// Entrada de mercadería por lote, y producto nuevo desde la sucursal.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createSelect } from '../../../../inventario-temporal/public/js/ui/select.js';
import { createCheckbox } from '../../../../inventario-temporal/public/js/ui/checkbox.js';
import { createDatePicker } from '../../../../inventario-temporal/public/js/ui/datepicker.js';
import { field, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { parseQuantity } from '../../../../inventario-temporal/public/js/shared/quantity.js';
import { CATEGORIES, TODAY, items } from '../data.js';
import { baseCost } from '../actions.js';
import { ZERO_PRICE, allowsFraction, money, pageHead, qty, stockOf } from '../ui.js';

const BASE_UNITS = ['unidad', 'libra', 'pastilla', 'frasco', 'dosis'];

function productOptions() {
  return items
    .filter((i) => i.kind === 'product' && i.active !== false)
    .map((i) => ({ value: i.id, label: i.name, detail: `${i.code} · hay ${qty(stockOf(i), i.baseUnit)}` }));
}

// Campo que todavía no se puede llenar, con el texto de por qué. Ocupa su lugar para que la línea no cambie de forma.
function staticField(label, text) {
  const value = h('p', { class: 'field-static' }, text);
  return { el: h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), value), value };
}

function entryLine(onRemove, onChange) {
  const line = {};
  // El select guarda esta misma lista: un producto nuevo se agrega aquí sin rehacer la línea ni perder lo escrito.
  line.options = productOptions();
  line.product = createSelect({
    ariaLabel: 'Producto',
    placeholder: 'Seleccionar el producto',
    options: line.options,
    onChange: () => refreshUnit(),
  });
  line.qty = textInput({ inputmode: 'decimal' });
  line.cost = textInput({ inputmode: 'decimal' });
  line.lot = textInput({ maxlength: 30, placeholder: 'Como viene en la caja' });
  line.expires = createDatePicker({ today: TODAY, label: 'Vencimiento' });
  line.f = {
    product: field({ label: 'Producto', control: line.product, className: 'entry-product' }),
    qty: field({ label: 'Cantidad', control: line.qty }),
    cost: field({ label: 'Costo de cada una', control: line.cost, hint: 'En lempiras, por la unidad elegida.' }),
    lot: field({ label: 'Lote (opcional)', control: line.lot, className: 'entry-lot' }),
    expires: field({ label: 'Vencimiento', control: line.expires }),
  };
  line.unitSlot = h('div', { class: 'entry-slot' }, staticField('Unidad', 'Según el producto').el);
  line.noExpiry = staticField('Vencimiento', 'Según el producto');
  line.title = h('h2', { class: 'entry-line-title' });
  const remove = h('button', { type: 'button', class: 'btn btn-small', onclick: () => onRemove(line) }, 'Quitar este producto');

  function refreshUnit() {
    const item = items.find((i) => i.id === line.product.value);
    line.f.expires.el.hidden = !item?.expires;
    line.noExpiry.el.hidden = Boolean(item?.expires);
    line.noExpiry.value.textContent = item ? 'Este producto no vence' : 'Según el producto';
    if (!item) {
      line.unitSlot.replaceChildren(staticField('Unidad', 'Según el producto').el);
      line.unit = null;
      return;
    }
    line.unit = createSelect({
      ariaLabel: 'Unidad',
      options: item.saleUnits.map((u) => ({ value: u.key, label: u.label })),
      value: item.saleUnits[0].key,
    });
    line.unitSlot.replaceChildren(field({ label: 'Unidad', control: line.unit }).el);
    onChange();
  }

  // Orden de los campos: producto y unidad en la primera fila; cantidad, costo, vencimiento y lote en la segunda.
  line.el = h(
    'section',
    { class: 'panel entry-line' },
    h('div', { class: 'entry-line-head' }, line.title, remove),
    h(
      'div',
      { class: 'entry-grid' },
      line.f.product.el,
      line.unitSlot,
      line.f.qty.el,
      line.f.cost.el,
      h('div', { class: 'entry-slot' }, line.f.expires.el, line.noExpiry.el),
      line.f.lot.el,
    ),
  );
  line.f.expires.el.hidden = true;
  line.removeButton = remove;
  return line;
}

function validateLine(line) {
  let ok = true;
  Object.values(line.f).forEach((x) => x.setError(''));
  const item = items.find((i) => i.id === line.product.value);
  if (!item) {
    line.f.product.setError('Seleccionar el producto que llegó.');
    return null;
  }
  const unit = item.saleUnits.find((u) => u.key === line.unit.value);
  const q = parseQuantity(line.qty.value, { allowFraction: allowsFraction(item, unit.key) });
  if (!q.ok) {
    line.f.qty.setError(q.error);
    ok = false;
  }
  const c = parseMoney(line.cost.value);
  if (!c.ok) {
    line.f.cost.setError(c.error === 'Ingresar el monto.' ? 'Ingresar el costo.' : c.error);
    ok = false;
  }
  let expiresOn = null;
  if (item.expires) {
    const error = line.expires.error();
    expiresOn = line.expires.value;
    if (error) {
      line.f.expires.setError(error);
      ok = false;
    } else if (!expiresOn) {
      line.f.expires.setError('Este producto vence: ingresar la fecha de vencimiento del lote.');
      ok = false;
    } else if (expiresOn < TODAY) {
      line.f.expires.setError('Esa fecha ya pasó. Revisar el vencimiento en el empaque del lote.');
      ok = false;
    }
  }
  if (!ok) return null;
  return { item, unit, qty: q.value, cost: c.value, code: line.lot.value.trim(), expiresOn };
}

export function renderEntry(container) {
  const lines = [];
  const list = h('div', { class: 'stack' });
  const total = h('p', { class: 'entry-total', 'aria-live': 'polite' });
  const saveButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Guardar entrada');

  function addLine() {
    const line = entryLine(removeLine, updateTotal);
    lines.push(line);
    paint();
    line.product.focus();
  }
  function removeLine(line) {
    lines.splice(lines.indexOf(line), 1);
    paint();
  }
  function paint() {
    list.replaceChildren(...lines.map((l) => l.el));
    lines.forEach((l, i) => {
      l.removeButton.hidden = lines.length === 1;
      l.title.textContent = `Producto ${i + 1}`;
    });
    updateTotal();
  }
  function addOption(item) {
    for (const l of lines) l.options.push(productOptions().find((o) => o.value === item.id));
  }
  function updateTotal() {
    let sum = 0;
    for (const l of lines) {
      const item = items.find((i) => i.id === l.product.value);
      const q = parseQuantity(l.qty.value, { allowFraction: item && l.unit ? allowsFraction(item, l.unit.value) : true });
      const c = parseMoney(l.cost.value, { required: false });
      if (q.ok && c.ok && c.value) sum += Math.round((c.value * q.value) / 1000);
    }
    total.replaceChildren(
      h('span', { class: 'entry-total-label' }, 'Costo total de la entrada'),
      h('strong', { class: 'num' }, money(sum)),
    );
  }

  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    list,
    h(
      'div',
      { class: 'panel entry-foot' },
      h('button', { type: 'button', class: 'btn', onclick: addLine }, 'Agregar otro producto'),
      h('div', { class: 'entry-foot-end' }, total, saveButton),
    ),
  );
  form.addEventListener('input', updateTotal);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;
    const valid = lines.map(validateLine);
    if (valid.some((v) => !v)) {
      toast('Revisar los campos marcados.', { type: 'error', key: 'entrada' });
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    saveButton.disabled = true;
    for (const v of valid) {
      const baseQty = Math.round((v.qty * v.unit.factor) / 1000);
      v.item.lots.push({ code: v.code, expiresOn: v.expiresOn, qty: baseQty, cost: baseCost(v.cost, v.unit.factor) });
    }
    toast(valid.length === 1 ? 'Entrada registrada' : `Entrada registrada: ${valid.length} productos`);
    renderEntry(container);
  });

  container.replaceChildren(
    pageHead(
      'Entrada de mercadería',
      `Lo que llegó hoy, ${TODAY}. Suma al inventario con su lote y su costo.`,
      h('button', { type: 'button', class: 'btn', onclick: () => newProductModal(addOption) }, 'Producto nuevo'),
    ),
    form,
  );
  addLine();
}

function newProductModal(onDone) {
  const code = textInput({ maxlength: 20 });
  const name = textInput({ maxlength: 80 });
  const category = createSelect({
    ariaLabel: 'Categoría',
    placeholder: 'Seleccionar la categoría',
    options: CATEGORIES.map((c) => ({ value: c, label: c })),
  });
  const unit = createSelect({
    ariaLabel: 'Unidad',
    placeholder: 'Seleccionar la unidad',
    options: BASE_UNITS.map((u) => ({ value: u, label: u })),
  });
  const fraction = createCheckbox({ label: 'Se vende por fracción (por libra o por pastilla)' });
  const expires = createCheckbox({ label: 'Lleva fecha de vencimiento' });
  const cost = textInput({ inputmode: 'decimal' });
  const price = textInput({ inputmode: 'decimal' });
  const f = {
    code: field({ label: 'Código', control: code }),
    name: field({ label: 'Nombre', control: name }),
    category: field({ label: 'Categoría', control: category }),
    unit: field({ label: 'Unidad', control: unit }),
    cost: field({ label: 'Costo', control: cost }),
    price: field({ label: 'Precio de venta en esta sucursal', control: price }),
  };
  openModal({
    title: 'Producto nuevo',
    size: 'lg',
    body: h(
      'div',
      { class: 'form-grid' },
      f.code.el,
      f.name.el,
      f.category.el,
      f.unit.el,
      f.cost.el,
      f.price.el,
      h('div', { class: 'span-2 stack' }, fraction.el, expires.el),
    ),
    submitLabel: 'Crear producto',
    onSubmit: () => {
      let ok = true;
      Object.values(f).forEach((x) => x.setError(''));
      if (!code.value.trim()) (f.code.setError('Ingresar el código.'), (ok = false));
      else if (items.some((i) => i.code.toLowerCase() === code.value.trim().toLowerCase())) {
        f.code.setError('Ya hay un producto o servicio con ese código.');
        ok = false;
      }
      if (!name.value.trim()) (f.name.setError('Ingresar el nombre.'), (ok = false));
      if (!category.value) (f.category.setError('Seleccionar la categoría.'), (ok = false));
      if (!unit.value) (f.unit.setError('Seleccionar la unidad.'), (ok = false));
      const c = parseMoney(cost.value);
      if (!c.ok) (f.cost.setError(c.error), (ok = false));
      const p = parseMoney(price.value);
      if (!p.ok) (f.price.setError(p.error), (ok = false));
      else if (p.value === 0) (f.price.setError(ZERO_PRICE), (ok = false));
      if (!ok) return false;
      const item = {
        id: `n${items.length + 1}`,
        kind: 'product',
        code: code.value.trim(),
        name: name.value.trim(),
        category: category.value,
        baseUnit: unit.value,
        expires: expires.checked,
        fraction: fraction.checked,
        saleUnits: [{ key: unit.value, label: unit.value[0].toUpperCase() + unit.value.slice(1), factor: 1000, price: p.value }],
        lots: [{ code: '', expiresOn: null, qty: 0, cost: c.value }],
      };
      items.push(item);
      toast('Producto creado. Ya se puede registrar su entrada.');
      onDone(item);
    },
  });
}
