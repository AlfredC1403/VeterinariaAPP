// Entrada de mercadería: lo que llegó a la sucursal, uno o varios productos, cada uno a su lote (plan, Fase 4).
import { h } from '../ui/dom.js';
import { field } from '../ui/field.js';
import { textInput } from '../ui/list-filters.js';
import { createSelect } from '../ui/select.js';
import { createDatePicker } from '../ui/datepicker.js';
import { toast } from '../ui/toast.js';
import { attentionChanged } from '../ui/attention.js';
import { errorState, loadingState } from '../ui/states.js';
import { ApiError, call } from '../api.js';
import { reportError, showError } from '../errors.js';
import { formatMoney, formatQuantityWithUnit, todayLocal } from '../shared/format.js';
import { MAX_MONEY_CENTS, parseMoney } from '../shared/money.js';
import { parseQuantity } from '../shared/quantity.js';
import { can } from '../shared/permissions.js';
import { moneyTextProblem } from '../shared/items.js';
import { ENTRY_LINES_MAX, expiryDateProblem } from '../shared/inventory.js';
import { openProductForm } from './products.js';

const SEARCH_PAGE = 10;
const BASE_UNIT = 'base';
const PRODUCT_MISSING = 'Seleccionar el producto que llegó.';
const TOTAL_TOO_LARGE = 'pasa de L 999,999,999,999.99. Revisar las cantidades y los costos.';
const LINES_FULL = `Esta entrada ya tiene ${ENTRY_LINES_MAX} productos. Guardarla y registrar el producto nuevo en otra entrada.`;
const INACTIVE = 'El producto está desactivado. Activarlo en Productos antes de registrar mercadería.';

async function findProducts(text) {
  const { rows } = await call('inventory.list', { search: text, pageSize: SEARCH_PAGE, status: 'active' });
  return rows.map(productOption);
}

const productOption = (p) => ({
  value: p.id,
  label: p.name,
  detail: `${p.code} · hay ${formatQuantityWithUnit(p.stockMilli, p.unitName)}`,
});

// Campo que todavía no se llena, con el texto de por qué. Ocupa su lugar para que la línea no cambie de forma.
function staticField(label, text) {
  const value = h('p', { class: 'field-static' }, text);
  return { el: h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), value), value };
}

// Una línea de la entrada: producto, unidad, cantidad, costo y, si vence, la fecha del lote.
// id es el UUID de la operación, generado al crear la línea: un reintento no la duplica (RD-30).
function entryLine({ onRemove, onChange }) {
  const line = { id: crypto.randomUUID(), item: null, unit: null };
  line.product = createSelect({
    ariaLabel: 'Producto',
    placeholder: 'Buscar el producto',
    search: findProducts,
    onChange: (itemId) => pickProduct(itemId),
  });
  line.qty = textInput({ inputmode: 'decimal', maxlength: 18 });
  line.cost = textInput({ inputmode: 'decimal', maxlength: 18 });
  line.expires = createDatePicker({ label: 'Vencimiento' });
  line.f = {
    itemId: field({ label: 'Producto', control: line.product }),
    quantityMilli: field({ label: 'Cantidad', control: line.qty }),
    unitCostCents: field({ label: 'Costo por unidad (L)', control: line.cost, hint: 'Por la unidad elegida. Puede ser 0.' }),
    expiresOn: field({ label: 'Vencimiento', control: line.expires }),
  };
  line.f.itemId.el.classList.add('entry-product');
  line.unitSlot = h('div', {}, staticField('Unidad', 'Según el producto').el);
  line.noExpiry = staticField('Vencimiento', 'Según el producto');
  line.title = h('h2', { class: 'entry-line-title' });
  line.removeButton = h('button', { type: 'button', class: 'btn btn-small', onclick: () => onRemove(line) }, 'Quitar este producto');

  // Los avisos eran del producto anterior.
  async function pickProduct(itemId) {
    for (const f of Object.values(line.f)) f.setError('');
    line.item = null;
    line.unit = null;
    delete line.f.saleUnitId;
    line.unitSlot.replaceChildren(staticField('Unidad', 'Cargando el producto...').el);
    let item;
    try {
      item = await call('inventory.get', { id: itemId });
    } catch (error) {
      // La respuesta de un producto que ya se cambió por otro no toca la línea.
      if (line.product.value !== itemId) return;
      showError(error);
      line.unitSlot.replaceChildren(staticField('Unidad', 'Según el producto').el);
      return;
    }
    if (line.product.value !== itemId) return;
    line.item = item;
    line.f.expiresOn.el.hidden = !item.tracksExpiry;
    line.noExpiry.el.hidden = item.tracksExpiry;
    line.noExpiry.value.textContent = 'Este producto no vence';
    line.unit = createSelect({
      ariaLabel: 'Unidad',
      options: [
        { value: BASE_UNIT, label: item.unitName },
        ...item.saleUnits.map((u) => ({ value: u.id, label: u.name, detail: formatQuantityWithUnit(u.factorMilli, item.unitName) })),
      ],
      value: BASE_UNIT,
      onChange: () => {
        line.f.unitCostCents.setError('');
        onChange();
      },
    });
    line.f.saleUnitId = field({ label: 'Unidad', control: line.unit });
    line.unitSlot.replaceChildren(line.f.saleUnitId.el);
    onChange();
  }

  line.setProduct = (item) => {
    line.product.setValue(item.id, productOption(item));
    return pickProduct(item.id);
  };

  line.el = h(
    'section',
    { class: 'panel' },
    h('div', { class: 'entry-line-head' }, line.title, line.removeButton),
    h(
      'div',
      { class: 'entry-grid' },
      line.f.itemId.el,
      line.unitSlot,
      line.f.quantityMilli.el,
      line.f.unitCostCents.el,
      h('div', {}, line.f.expiresOn.el, line.noExpiry.el),
    ),
  );
  line.f.expiresOn.el.hidden = true;
  return line;
}

// Revisa una línea y marca cada campo con su aviso (RD-22). Devuelve lo que se manda, o null.
function checkLine(line) {
  for (const f of Object.values(line.f)) f.setError('');
  if (!line.item) {
    line.f.itemId.setError(PRODUCT_MISSING);
    return null;
  }
  let ok = true;
  const qty = parseQuantity(line.qty.value, { allowFraction: line.item.allowsFraction });
  if (!qty.ok) {
    line.f.quantityMilli.setError(qty.error);
    ok = false;
  }
  const costProblem = moneyTextProblem(line.cost.value, { empty: 'Ingresar el costo. Puede ser 0.' });
  if (costProblem) {
    line.f.unitCostCents.setError(costProblem);
    ok = false;
  }
  let expiresOn = null;
  if (line.item.tracksExpiry) {
    expiresOn = line.expires.value;
    const problem = line.expires.error() || expiryDateProblem(expiresOn, { today: todayLocal() });
    if (problem) {
      line.f.expiresOn.setError(problem);
      ok = false;
    }
  }
  if (!ok) return null;
  return {
    id: line.id,
    itemId: line.item.id,
    saleUnitId: line.unit.value === BASE_UNIT ? null : line.unit.value,
    quantityMilli: qty.value,
    unitCostCents: parseMoney(line.cost.value).value,
    expiresOn,
  };
}

// Costo de la línea en centavos, redondeado al centavo; null si falta un dato. En BigInt: cantidad por costo puede pasar
// del entero exacto de JavaScript.
function lineCost(line) {
  if (!line.item || !line.unit) return null;
  const qty = parseQuantity(line.qty.value, { allowFraction: line.item.allowsFraction });
  const cost = parseMoney(line.cost.value, { required: false });
  if (!qty.ok || !cost.ok || cost.value === null) return null;
  return (BigInt(qty.value) * BigInt(cost.value) + 500n) / 1000n;
}

// productId: el producto con que empieza la primera línea, al llegar desde su página.
export function renderEntry(main, { user, productId = null }) {
  const lines = [];
  const list = h('div', { class: 'stack' });
  const total = h('p', { class: 'entry-total', 'aria-live': 'polite' });
  const save = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Guardar entrada');
  const addButton = h('button', { type: 'button', class: 'btn', onclick: () => addLine({ focus: true }) }, 'Agregar otro producto');
  const title = h('h1', { tabindex: '-1' }, 'Entrada de mercadería');
  let busy = false;

  function addLine({ focus = false } = {}) {
    const line = entryLine({ onRemove: removeLine, onChange: updateTotal });
    lines.push(line);
    paint();
    if (focus) line.product.focus();
    return line;
  }

  function removeLine(line) {
    const index = lines.indexOf(line);
    lines.splice(index, 1);
    paint();
    lines[Math.min(index, lines.length - 1)].product.focus();
  }

  function paint() {
    list.replaceChildren(...lines.map((l) => l.el));
    lines.forEach((l, i) => {
      l.removeButton.hidden = lines.length === 1;
      l.title.textContent = `Producto ${i + 1}`;
      l.removeButton.setAttribute('aria-label', `Quitar el producto ${i + 1}`);
    });
    addButton.hidden = lines.length >= ENTRY_LINES_MAX;
    updateTotal();
  }

  function updateTotal() {
    const sum = lines.reduce((acc, l) => acc + (lineCost(l) ?? 0n), 0n);
    const shown = sum > BigInt(MAX_MONEY_CENTS) ? TOTAL_TOO_LARGE : formatMoney(Number(sum));
    total.replaceChildren(h('span', {}, 'Costo total de la entrada:'), h('strong', { class: 'num' }, shown));
  }

  function newProduct() {
    openProductForm({
      done: (created) => {
        toast('Producto creado.');
        const empty = lines.find((l) => !l.product.value) ?? (lines.length < ENTRY_LINES_MAX ? addLine() : null);
        if (!empty) {
          toast(LINES_FULL);
          return;
        }
        empty.setProduct({ ...created, stockMilli: 0 }).then(() => empty.qty.focus());
      },
    });
  }

  // Un aviso de la capa de datos dice en field la línea y el campo: "lines.1.expiresOn".
  function showServerError(error) {
    const match = error instanceof ApiError && /^lines\.(\d+)\.(\w+)$/.exec(error.field ?? '');
    const line = match && lines[Number(match[1])];
    const target = line?.f[match[2]] ?? line?.f.itemId;
    if (!target) return false;
    target.setError(error.message);
    target.el.querySelector('input, button')?.focus();
    return true;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const values = lines.map(checkLine);
    if (values.some((v) => !v)) {
      main.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    // Mientras guarda, el botón no responde a otro clic (RD-30) y las líneas no cambian: un aviso de la capa de datos
    // dice el número de la línea que se mandó.
    busy = true;
    save.setAttribute('aria-disabled', 'true');
    save.textContent = 'Guardando...';
    list.inert = true;
    addButton.inert = true;
    let saved = false;
    try {
      await call('inventory.entries', { lines: values });
      saved = true;
    } catch (error) {
      list.inert = false;
      if (!showServerError(error)) {
        showError(error);
        save.focus();
      }
    } finally {
      busy = false;
      list.inert = false;
      addButton.inert = false;
      save.removeAttribute('aria-disabled');
      save.textContent = 'Guardar entrada';
    }
    if (!saved) return;
    attentionChanged();
    toast(values.length === 1 ? 'Entrada registrada.' : `Entrada registrada: ${values.length} productos.`);
    // La pantalla nueva trae su propio título: el foco va ahí para empezar otra entrada con el teclado.
    renderEntry(main, { user });
    main.querySelector('h1')?.focus();
  }

  const form = h(
    'form',
    { class: 'stack', novalidate: true, onsubmit: submit },
    list,
    h('div', { class: 'panel entry-foot' }, addButton, h('div', { class: 'entry-foot-end' }, total, save)),
  );
  form.addEventListener('input', updateTotal);

  async function start() {
    const first = addLine();
    if (productId === null) return;
    main.replaceChildren(loadingState('Cargando el producto...'));
    try {
      const item = await call('inventory.get', { id: productId });
      if (item.active) await first.setProduct(item);
      else showError(new ApiError(INACTIVE));
    } catch (error) {
      // Un producto que ya no existe deja la entrada vacía, con el aviso; otro fallo se puede reintentar.
      if (error instanceof ApiError) showError(error);
      else {
        reportError(error);
        main.replaceChildren(errorState({ retry: () => renderEntry(main, { user, productId }) }));
        return;
      }
    }
    draw();
  }

  function draw() {
    main.replaceChildren(
      h(
        'div',
        { class: 'page-head' },
        h('div', {}, title, h('p', { class: 'muted' }, 'Cada producto entra a su lote, con su costo y, si vence, su fecha.')),
        can(user, 'products.manage') ? h('button', { type: 'button', class: 'btn', onclick: newProduct }, 'Producto nuevo') : null,
      ),
      form,
    );
  }

  draw();
  start();
}
