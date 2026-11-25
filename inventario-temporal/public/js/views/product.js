import { api } from '../api.js';
import { DEFAULT_PAGE_SIZE } from '../shared/constants.js';
import { h } from '../ui/dom.js';
import { errorState, loadingState } from '../ui/states.js';
import { pagination } from '../ui/pagination.js';
import { can, session } from '../state.js';
import { openBatchModal, openCopyProductModal, openEntryModal, openOutputModal, openProductModal } from './forms.js';
import { operationsList } from './operations.js';
import { dataTable, date, expiryChip, money, pageHead, qty } from './common.js';
import { pagedList } from './paged-list.js';

// Pantallas que abren el detalle con ?desde= para que el enlace de arriba vuelva a ellas.
const BACK_LINKS = { vencimientos: { href: '#/vencimientos', label: 'Volver a Vencimientos' } };
const INVENTORY_LINK = { href: '#/inventario', label: 'Volver al inventario' };

export async function renderProduct(container, { params, query }) {
  container.replaceChildren(loadingState());
  let product;
  const back = BACK_LINKS[query?.get('desde')] ?? INVENTORY_LINK;
  const backLink = () => h('p', {}, h('a', { href: back.href }, back.label));
  const reload = () => renderProduct(container, { params, query });
  const branchQuery = { branchId: session.branchId };
  // Sucursales a las que se puede copiar: solo las pide quien ve todas. Si fallan, el detalle se muestra
  // igual y solo falta el botón Copiar a otras sucursales.
  const copyTargetsLoad =
    can('branches.all') && can('products.create')
      ? api(`/api/products/${params.id}/copy-targets`, { query: branchQuery }).then(
          (r) => r.items,
          () => [],
        )
      : Promise.resolve([]);
  let copyTargets;
  try {
    [product, copyTargets] = await Promise.all([api(`/api/products/${params.id}`, { query: branchQuery }), copyTargetsLoad]);
  } catch (error) {
    // Un producto de otra sucursal no aparece por reintentar: solo queda volver a la lista.
    container.replaceChildren(backLink(), errorState(error, error.status === 404 ? null : reload));
    return;
  }

  const batchesEl = h('div', {});
  const renderBatches = ({ page, pageSize }) => {
    const pages = Math.max(1, Math.ceil(product.batches.length / pageSize));
    batchesEl.replaceChildren(
      dataTable({
        caption: 'Lotes con existencia',
        rows: product.batches.slice((page - 1) * pageSize, page * pageSize),
        columns: [
          { label: 'Lote', className: 'cell-wrap', render: (b) => b.lotCode ?? 'Sin lote' },
          { label: 'Vencimiento', render: (b) => expiryChip(b.expiryStatus, b.expiresOn) },
          { label: 'Existencia', num: true, render: (b) => qty(b.stock, product.unit) },
          ...(can('inventory.entry')
            ? [
                {
                  label: 'Acciones',
                  render: (b) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        class: 'btn btn-small',
                        'aria-label': `Corregir lote ${b.lotCode ?? 'sin número'}`,
                        onclick: () => openBatchModal({ product, batch: b, onDone: reload }),
                      },
                      'Corregir',
                    ),
                },
              ]
            : []),
        ],
      }),
      ...(product.batches.length > 10
        ? [pagination({ total: product.batches.length, page, pageSize, pages, onChange: renderBatches })]
        : []),
    );
  };
  renderBatches({ page: 1, pageSize: DEFAULT_PAGE_SIZE });

  // Los lotes terminados se piden al abrir la sección: la mayoría de las veces no hacen falta.
  let finished = null;
  const finishedBody = h('div', { id: 'finished-batches', hidden: true });
  const finishedToggle = h(
    'button',
    {
      type: 'button',
      class: 'btn btn-small',
      'aria-expanded': 'false',
      'aria-controls': 'finished-batches',
      'aria-label': 'Mostrar lotes terminados',
      onclick: () => {
        const open = finishedBody.hidden;
        finishedBody.hidden = !open;
        finishedToggle.setAttribute('aria-expanded', String(open));
        finishedToggle.textContent = open ? 'Ocultar' : 'Mostrar';
        finishedToggle.setAttribute('aria-label', open ? 'Ocultar lotes terminados' : 'Mostrar lotes terminados');
        if (open && !finished) {
          finished = pagedList({
            key: 'product-finished-batches',
            path: `/api/products/${product.id}/finished-batches`,
            query: () => ({ branchId: session.branchId }),
            caption: 'Lotes terminados',
            emptyText: 'Este producto todavía no tiene lotes terminados.',
            columns: [
              { label: 'Lote', className: 'cell-wrap', render: (b) => b.lotCode ?? 'Sin lote' },
              { label: 'Vencimiento', render: (b) => b.expiresOn ?? 'Sin vencimiento' },
              { label: 'Entró', num: true, render: (b) => qty(b.entered, product.unit) },
              { label: 'Se terminó', render: (b) => date(b.finishedAt) },
            ],
          });
          finishedBody.append(finished.el);
          finished.resetPage();
        }
      },
    },
    'Mostrar',
  );

  const history = operationsList({ listKey: `product-ops`, productId: product.id, onChanged: reload });
  const actions = [
    // Un producto desactivado no se copia: primero se activa con Editar producto.
    product.active && copyTargets.some((t) => !t.existing)
      ? h(
          'button',
          { type: 'button', class: 'btn', onclick: () => openCopyProductModal({ product, targets: copyTargets, onDone: reload }) },
          'Copiar a otras sucursales',
        )
      : null,
    can('products.edit')
      ? h('button', { type: 'button', class: 'btn', onclick: () => openProductModal({ product, onDone: reload }) }, 'Editar producto')
      : null,
    can('inventory.output')
      ? h(
          'button',
          { type: 'button', class: 'btn', disabled: product.stock <= 0, onclick: () => openOutputModal({ product, onDone: reload }) },
          'Registrar salida',
        )
      : null,
    can('inventory.entry')
      ? h(
          'button',
          { type: 'button', class: 'btn btn-primary', onclick: () => openEntryModal({ product, onDone: reload }) },
          'Registrar entrada',
        )
      : null,
  ];

  container.replaceChildren(
    backLink(),
    pageHead(
      product.name,
      [product.code ? `Código ${product.code}` : null, product.categoryName, product.active ? null : 'Inactivo']
        .filter(Boolean)
        .join(' · '),
      ...actions,
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'dl',
        { class: 'summary' },
        h(
          'div',
          {},
          h('dt', {}, 'Existencia'),
          h(
            'dd',
            {},
            qty(product.stock, product.unit),
            product.lowStock ? [' ', h('span', { class: 'chip chip-low' }, product.stock <= 0 ? 'Agotado' : 'Existencia baja')] : null,
          ),
        ),
        h('div', {}, h('dt', {}, 'Próximo vencimiento'), h('dd', {}, expiryChip(product.expiryStatus, product.nextExpiry))),
        h('div', {}, h('dt', {}, 'Precio de venta'), h('dd', {}, money(product.salePriceCents))),
        h('div', {}, h('dt', {}, 'Costo'), h('dd', {}, money(product.costCents))),
        h('div', {}, h('dt', {}, 'Se maneja por'), h('dd', {}, product.allowsFraction ? `${product.unit}, con fracciones` : product.unit)),
      ),
    ),
    h(
      'section',
      { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', {}, 'Lotes con existencia')),
      product.batches.length
        ? batchesEl
        : h(
            'p',
            { class: 'muted' },
            can('inventory.entry') ? 'Sin existencia. Registrar una entrada para agregar un lote.' : 'Sin existencia.',
          ),
      product.batches.length > 1 ? h('p', { class: 'muted small' }, 'Las salidas descuentan primero del lote que vence antes.') : null,
    ),
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, 'Lotes terminados'), finishedToggle), finishedBody),
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, 'Movimientos')), history.el),
  );
  await history.load();
}
