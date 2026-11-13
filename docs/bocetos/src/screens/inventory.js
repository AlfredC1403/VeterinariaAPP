// Inventario: lista con alertas, detalle del producto con lotes, precio de la sucursal y ajuste con motivo.
import { h } from '../../../../inventario-temporal/public/js/ui/dom.js';
import { openModal } from '../../../../inventario-temporal/public/js/ui/modal.js';
import { toast } from '../../../../inventario-temporal/public/js/ui/toast.js';
import { createSelect } from '../../../../inventario-temporal/public/js/ui/select.js';
import { field, textArea, textInput } from '../../../../inventario-temporal/public/js/ui/field.js';
import { parseQuantity } from '../../../../inventario-temporal/public/js/shared/quantity.js';
import { centsToPlain, parseMoney } from '../../../../inventario-temporal/public/js/shared/money.js';
import { normalizeText } from '../../../../inventario-temporal/public/js/shared/text.js';
import { CATEGORIES, TODAY, adjustments, items, settings } from '../data.js';
import { currentUser, stamp } from '../actions.js';
import { listState } from '../store.js';
import {
  baseAllowsFraction,
  dataTable,
  emptyState,
  expiryChip,
  itemById,
  itemExpiry,
  lotStatus,
  money,
  pageHead,
  pagedTable,
  qty,
  stockChip,
  stockOf,
  ZERO_PRICE,
} from '../ui.js';

// Las etiquetas salen de la configuración de la sucursal, que el administrador puede cambiar.
const statusOptions = () => [
  { value: 'all', label: 'Todos' },
  { value: 'expired', label: 'Con lotes vencidos' },
  { value: 'red', label: `Vencen en ${settings.redDays} días o menos` },
  { value: 'yellow', label: `Vencen en ${settings.redDays + 1} a ${settings.yellowDays} días` },
  { value: 'low', label: 'Por acabarse' },
  { value: 'inactive', label: 'Desactivados' },
];

const ADJUST_REASONS = ['Dañado', 'Perdido', 'Vencido', 'Diferencia de conteo'];

function matchesStatus(item, status) {
  if (status === 'inactive') return item.active === false;
  if (item.active === false) return false;
  if (status === 'all') return true;
  if (status === 'low') return stockOf(item) <= settings.minQty;
  return item.lots.some((l) => l.qty > 0 && l.expiresOn && lotStatus(l) === status);
}

export function renderInventory(container) {
  const state = listState('inventario');
  state.status ??= 'all';
  state.category ??= 'all';
  const search = textInput({ value: state.search ?? '', placeholder: 'Nombre o código' });
  const category = createSelect({
    ariaLabel: 'Categoría',
    options: [{ value: 'all', label: 'Todas' }, ...CATEGORIES.map((c) => ({ value: c, label: c }))],
    value: state.category,
    onChange: (v) => {
      state.category = v;
      state.page = 1;
      paint();
    },
  });
  const status = createSelect({
    ariaLabel: 'Alerta',
    options: statusOptions(),
    value: state.status,
    onChange: (v) => {
      state.status = v;
      state.page = 1;
      paint();
    },
  });
  const holder = h('div', {});

  function paint() {
    const text = normalizeText(state.search ?? '');
    const rows = items.filter(
      (i) =>
        i.kind === 'product' &&
        (!text || normalizeText(`${i.name} ${i.code}`).includes(text)) &&
        (state.category === 'all' || i.category === state.category) &&
        matchesStatus(i, state.status),
    );
    holder.replaceChildren(
      pagedTable({
        state,
        caption: 'Productos de la sucursal',
        rows,
        empty: emptyState(
          'Ningún producto coincide con los filtros. Quitar la búsqueda o elegir Todas y Todos.',
          h(
            'button',
            {
              type: 'button',
              class: 'btn',
              onclick: () => {
                Object.assign(state, { search: '', category: 'all', status: 'all', page: 1 });
                renderInventory(container);
              },
            },
            'Quitar filtros',
          ),
        ),
        onRowClick: (item) => (location.hash = `#/producto/${item.id}`),
        columns: [
          { label: 'Código', render: (i) => h('span', { class: 'nowrap' }, i.code) },
          { label: 'Producto', render: (i) => h('a', { href: `#/producto/${i.id}`, class: 'cell-title' }, i.name) },
          { label: 'Categoría', render: (i) => i.category },
          { label: 'Existencia', num: true, render: (i) => qty(stockOf(i), i.baseUnit) },
          {
            label: 'Precio',
            num: true,
            // Cada precio en un solo renglón; si no caben juntos, bajan de línea entre uno y otro.
            render: (i) =>
              h(
                'span',
                { class: 'price-list' },
                i.saleUnits.map((u, n) => [n ? ' · ' : '', h('span', { class: 'nowrap' }, `${money(u.price)} ${u.label.toLowerCase()}`)]),
              ),
          },
          {
            label: 'Alertas',
            render: (i) => {
              const e = itemExpiry(i);
              if (i.active === false) return h('span', { class: 'chip chip-neutral' }, 'Desactivado');
              return h('span', { class: 'chips' }, e.status !== 'none' ? expiryChip(e.status, e.expiresOn) : null, stockChip(i));
            },
          },
        ],
      }),
    );
  }

  search.addEventListener('input', () => {
    state.search = search.value;
    state.page = 1;
    paint();
  });
  container.replaceChildren(
    pageHead('Inventario', `Existencias al ${TODAY}`, h('a', { href: '#/entrada', class: 'btn btn-primary' }, 'Registrar mercadería')),
    h(
      'section',
      { class: 'panel' },
      h(
        'div',
        { class: 'toolbar' },
        field({ label: 'Buscar', control: search, className: 'field-search' }).el,
        field({ label: 'Categoría', control: category }).el,
        field({ label: 'Alerta', control: status }).el,
      ),
      holder,
    ),
  );
  paint();
}

function adjustModal(item, refresh) {
  const lots = item.lots.filter((l) => l.qty > 0);
  const lot = createSelect({
    ariaLabel: 'Lote',
    placeholder: 'Seleccionar el lote',
    options: lots.map((l, i) => ({
      value: String(i),
      label: l.code ? `Lote ${l.code}` : 'Sin lote',
      detail: `${qty(l.qty, item.baseUnit)}${l.expiresOn ? `, vence ${l.expiresOn}` : ''}`,
    })),
  });
  const reason = createSelect({
    ariaLabel: 'Motivo',
    placeholder: 'Seleccionar el motivo',
    options: ADJUST_REASONS.map((r) => ({ value: r, label: r })),
  });
  const amount = textInput({ inputmode: 'decimal' });
  const note = textArea({ maxlength: 200 });
  const f = {
    lot: field({ label: 'Lote', control: lot }),
    amount: field({ label: `Cantidad que se rebaja, en ${item.baseUnit}`, control: amount }),
    reason: field({ label: 'Motivo', control: reason }),
    note: field({ label: 'Detalle (opcional)', control: note }),
  };
  openModal({
    title: `Ajuste de inventario: ${item.name}`,
    size: 'md',
    body: h(
      'div',
      { class: 'stack' },
      h('p', {}, 'Rebaja lo dañado, perdido o vencido. La existencia no se edita: el ajuste queda como un movimiento con su motivo.'),
      f.lot.el,
      f.amount.el,
      f.reason.el,
      f.note.el,
    ),
    submitLabel: 'Registrar ajuste',
    onSubmit: () => {
      let ok = true;
      Object.values(f).forEach((x) => x.setError(''));
      const target = lot.value === null ? null : lots[Number(lot.value)];
      if (!target) {
        f.lot.setError('Seleccionar el lote del que sale.');
        ok = false;
      }
      const p = parseQuantity(amount.value, { allowFraction: baseAllowsFraction(item) });
      if (!p.ok) {
        f.amount.setError(p.error);
        ok = false;
      } else if (target && p.value > target.qty) {
        f.amount.setError(`El lote tiene ${qty(target.qty, item.baseUnit)}. La cantidad no puede pasar de eso.`);
        ok = false;
      }
      if (!reason.value) {
        f.reason.setError('Seleccionar el motivo del ajuste.');
        ok = false;
      }
      if (!ok) return false;
      target.qty -= p.value;
      adjustments.push({
        at: stamp(),
        itemId: item.id,
        reason: note.value.trim() ? `${reason.value}: ${note.value.trim()}` : reason.value,
        qty: p.value,
        cost: target.cost,
        user: currentUser(),
      });
      toast('Ajuste registrado');
      setTimeout(refresh);
    },
  });
}

function editProductModal(item, refresh) {
  const code = textInput({ value: item.code, maxlength: 20 });
  const name = textInput({ value: item.name, maxlength: 80 });
  const category = createSelect({
    ariaLabel: 'Categoría',
    options: CATEGORIES.map((c) => ({ value: c, label: c })),
    value: item.category,
  });
  const f = {
    code: field({ label: 'Código', control: code }),
    name: field({ label: 'Nombre', control: name }),
    category: field({ label: 'Categoría', control: category }),
  };
  openModal({
    title: `Editar ${item.name}`,
    size: 'md',
    body: h('div', { class: 'stack' }, f.code.el, f.name.el, f.category.el),
    submitLabel: 'Guardar cambios',
    onSubmit: () => {
      let ok = true;
      const newCode = code.value.trim();
      f.code.setError('');
      f.name.setError('');
      if (!newCode) {
        f.code.setError('Ingresar el código.');
        ok = false;
      } else if (items.some((i) => i !== item && i.code.toLowerCase() === newCode.toLowerCase())) {
        f.code.setError('Ya hay un producto o servicio con ese código.');
        ok = false;
      }
      if (!name.value.trim()) {
        f.name.setError('Ingresar el nombre.');
        ok = false;
      }
      if (!ok) return false;
      Object.assign(item, { code: newCode, name: name.value.trim(), category: category.value });
      toast('Producto guardado');
      setTimeout(refresh);
    },
  });
}

// Precio de cada unidad de venta en esta sucursal, y una unidad nueva si hace falta (saco, caja).
function pricesModal(item, refresh) {
  const rows = item.saleUnits.map((u) => {
    const input = textInput({ value: centsToPlain(u.price), inputmode: 'decimal' });
    return {
      unit: u,
      input,
      field: field({ label: `Precio por ${u.label.toLowerCase()}`, control: input, hint: `Equivale a ${qty(u.factor, item.baseUnit)}.` }),
    };
  });
  const newLabel = textInput({ maxlength: 30, placeholder: 'Por ejemplo: Caja de 10' });
  const newFactor = textInput({ inputmode: 'decimal' });
  const newPrice = textInput({ inputmode: 'decimal' });
  const nf = {
    label: field({ label: 'Nombre de la unidad', control: newLabel }),
    factor: field({ label: `Equivale a, en ${item.baseUnit}`, control: newFactor }),
    price: field({ label: 'Precio', control: newPrice }),
  };
  openModal({
    title: `Precios de ${item.name}`,
    size: 'lg',
    body: h(
      'div',
      { class: 'stack' },
      h(
        'p',
        {},
        'El precio nuevo se usa desde la próxima venta. Las ventas pasadas guardan el precio que tenían, y el cambio queda en la auditoría.',
      ),
      h(
        'div',
        { class: 'form-grid' },
        rows.map((r) => r.field.el),
      ),
      h('h3', {}, 'Agregar una unidad de venta (opcional)'),
      h('div', { class: 'form-grid form-grid-3' }, nf.label.el, nf.factor.el, nf.price.el),
    ),
    submitLabel: 'Guardar precios',
    onSubmit: () => {
      let ok = true;
      const prices = rows.map((r) => {
        const p = parseMoney(r.input.value);
        r.field.setError(p.ok ? (p.value === 0 ? ZERO_PRICE : '') : p.error);
        if (!p.ok || p.value === 0) ok = false;
        return p.value;
      });
      Object.values(nf).forEach((x) => x.setError(''));
      const adding = newLabel.value.trim() || newFactor.value.trim() || newPrice.value.trim();
      let extra = null;
      if (adding) {
        const factor = parseQuantity(newFactor.value);
        const price = parseMoney(newPrice.value);
        if (!newLabel.value.trim()) (nf.label.setError('Ingresar el nombre de la unidad.'), (ok = false));
        else if (item.saleUnits.some((u) => u.label.toLowerCase() === newLabel.value.trim().toLowerCase())) {
          nf.label.setError('Ya hay una unidad con ese nombre.');
          ok = false;
        }
        if (!factor.ok) (nf.factor.setError(factor.error), (ok = false));
        if (!price.ok) (nf.price.setError(price.error), (ok = false));
        else if (price.value === 0) (nf.price.setError(ZERO_PRICE), (ok = false));
        if (ok) extra = { key: `u${item.saleUnits.length + 1}`, label: newLabel.value.trim(), factor: factor.value, price: price.value };
      }
      if (!ok) return false;
      item.saleUnits.forEach((u, i) => (u.price = prices[i]));
      if (extra) item.saleUnits.push(extra);
      toast('Precios guardados');
      setTimeout(refresh);
    },
  });
}

function toggleActiveModal(item, refresh) {
  const deactivating = item.active !== false;
  openModal({
    title: deactivating ? `Desactivar ${item.name}` : `Activar ${item.name}`,
    size: 'sm',
    danger: deactivating,
    body: h(
      'p',
      {},
      deactivating
        ? 'Deja de aparecer al vender y al registrar mercadería. Sus ventas, lotes y movimientos se conservan, y se puede activar de nuevo.'
        : 'Vuelve a aparecer al vender y al registrar mercadería.',
    ),
    submitLabel: deactivating ? 'Desactivar producto' : 'Activar producto',
    onSubmit: () => {
      item.active = !deactivating;
      toast(deactivating ? 'Producto desactivado' : 'Producto activado');
      setTimeout(refresh);
    },
  });
}

export function renderItem(container, { params, refresh }) {
  const item = itemById(params[0]);
  if (!item || item.kind !== 'product') {
    container.replaceChildren(
      pageHead('Producto no encontrado'),
      h(
        'section',
        { class: 'panel' },
        emptyState('Este producto no existe en la sucursal.', h('a', { href: '#/inventario', class: 'btn' }, 'Volver al inventario')),
      ),
    );
    return;
  }
  const lots = item.lots.filter((l) => l.qty > 0).sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999'));
  container.replaceChildren(
    h('p', {}, h('a', { href: '#/inventario' }, 'Volver al inventario')),
    pageHead(
      item.name,
      `${item.code} · ${item.category}${item.active === false ? ' · Desactivado' : ''}`,
      h('button', { type: 'button', class: 'btn', onclick: () => editProductModal(item, refresh) }, 'Editar producto'),
      h(
        'button',
        { type: 'button', class: 'btn', disabled: !lots.length, onclick: () => adjustModal(item, refresh) },
        'Ajuste de inventario',
      ),
      item.active === false ? null : h('a', { href: '#/entrada', class: 'btn btn-primary' }, 'Registrar mercadería'),
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'dl',
        { class: 'summary' },
        h('div', {}, h('dt', {}, 'Existencia'), h('dd', {}, qty(stockOf(item), item.baseUnit))),
        h('div', {}, h('dt', {}, 'Lleva vencimiento'), h('dd', {}, item.expires ? 'Sí' : 'No')),
        h('div', {}, h('dt', {}, 'Costo por unidad base'), h('dd', {}, money(item.lots[0].cost))),
      ),
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', {}, 'Precio en esta sucursal'),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => pricesModal(item, refresh) }, 'Cambiar precios'),
      ),
      dataTable({
        caption: 'Unidades de venta',
        rows: item.saleUnits,
        columns: [
          { label: 'Se vende por', render: (u) => u.label },
          { label: 'Equivale a', render: (u) => qty(u.factor, item.baseUnit) },
          { label: 'Precio', num: true, render: (u) => money(u.price) },
        ],
      }),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Lotes'), h('p', { class: 'muted small' }, 'Se vende primero el que vence antes.')),
      lots.length
        ? dataTable({
            caption: 'Lotes con existencia',
            rows: lots,
            columns: [
              { label: 'Lote', render: (l) => l.code || 'Sin lote' },
              { label: 'Vence', render: (l) => (l.expiresOn ? expiryChip(lotStatus(l), l.expiresOn) : expiryChip('none')) },
              { label: 'Existencia', num: true, render: (l) => qty(l.qty, item.baseUnit) },
              { label: 'Costo', num: true, render: (l) => money(l.cost) },
            ],
          })
        : emptyState(
            'Sin existencia. Registrar la mercadería que llegue para que aparezca aquí.',
            h('a', { href: '#/entrada', class: 'btn' }, 'Registrar mercadería'),
          ),
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', {}, item.active === false ? 'Producto desactivado' : 'Dejar de vender este producto'),
        h(
          'button',
          { type: 'button', class: item.active === false ? 'btn' : 'btn btn-danger', onclick: () => toggleActiveModal(item, refresh) },
          item.active === false ? 'Activar producto' : 'Desactivar producto',
        ),
      ),
      h('p', { class: 'muted' }, 'Desactivar no borra nada: el historial de ventas y movimientos se conserva.'),
    ),
  );
}
