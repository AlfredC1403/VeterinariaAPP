import { h, uid } from './dom.js';
import { labelStep, niceTicks } from '../shared/chart-scale.js';

// Gráficas en HTML: el tamaño de cada barra va en una variable CSS que se escribe por CSSOM,
// porque la política de seguridad no permite atributos style.
function sized(el, name, fraction) {
  el.style.setProperty(name, `${Math.max(0, Math.min(1, fraction)) * 100}%`);
  return el;
}

// Barras horizontales ordenadas, con el valor al final de cada una.
// rows: [{ label, value, text }], value >= 0 en la unidad que se compara; text es como se muestra.
export function barChart({ title, rows, emptyText }) {
  const titleId = uid('chart');
  const max = Math.max(0, ...rows.map((r) => r.value));
  const body =
    max === 0
      ? h('p', { class: 'muted small' }, emptyText)
      : h(
          'ul',
          { class: 'bar-list' },
          rows.map((r) =>
            h(
              'li',
              { class: 'bar-row' },
              h('span', { class: 'bar-label' }, r.label),
              h('span', { class: 'bar-track', 'aria-hidden': 'true' }, sized(h('span', { class: 'bar' }), '--bar-size', r.value / max)),
              h('span', { class: 'bar-value' }, r.text),
            ),
          ),
        );
  return h('figure', { class: 'chart', 'aria-labelledby': titleId }, h('figcaption', { class: 'chart-title', id: titleId }, title), body);
}

// Cuántas fechas caben a lo ancho, según el espacio por fecha que fija --chart-x-label-space.
function labelsThatFit(el) {
  const space = getComputedStyle(el).getPropertyValue('--chart-x-label-space');
  const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Math.floor(el.clientWidth / (Number.parseFloat(space) * rootSize));
}

// Columnas a lo largo del tiempo. points: [{ axisLabel, name, value, text, detail }].
// Al pasar el mouse, tocar o recorrer con las flechas se muestra el valor de cada columna; la tabla
// oculta deja los mismos datos a los lectores de pantalla.
export function columnChart({ title, points, tickText, emptyText }) {
  const titleId = uid('chart');
  const figure = h('figure', { class: 'chart', 'aria-labelledby': titleId }, h('figcaption', { class: 'chart-title', id: titleId }, title));
  const max = Math.max(0, ...points.map((p) => p.value));
  if (max === 0) {
    figure.append(h('p', { class: 'muted small' }, emptyText));
    return figure;
  }
  const ticks = niceTicks(max);
  const top = ticks.at(-1);

  const columns = points.map((p) =>
    h('div', { class: 'col' }, sized(h('span', { class: 'col-bar', 'aria-hidden': 'true' }), '--bar-size', p.value / top)),
  );
  const tooltip = h('div', { class: 'chart-tooltip', 'aria-live': 'polite', hidden: true });
  const plot = h(
    'div',
    {
      class: 'col-plot',
      tabindex: '0',
      role: 'group',
      'aria-label': `${title}. Usar las flechas para recorrer las fechas.`,
    },
    ticks.map((t) => sized(h('span', { class: 'col-grid', 'aria-hidden': 'true' }), '--grid-at', t / top)),
    h('div', { class: 'col-row' }, columns),
    tooltip,
  );
  const axis = h(
    'div',
    { class: 'col-axis', 'aria-hidden': 'true' },
    ticks.map((t) => sized(h('span', { class: 'col-tick' }, tickText(t)), '--grid-at', t / top)),
  );
  const labelSlots = points.map(() => h('span', {}));
  const labels = h('div', { class: 'col-labels', 'aria-hidden': 'true' }, labelSlots);
  // Se vuelven a repartir al cambiar el ancho, por ejemplo al girar el celular.
  let width = -1;
  const observer = new ResizeObserver(() => {
    if (!labels.isConnected) return observer.disconnect();
    if (labels.clientWidth === width) return;
    width = labels.clientWidth;
    const step = labelStep(points.length, labelsThatFit(labels));
    // Una fecha sin `step` columnas a su derecha se saldría de la gráfica, así que no se pone.
    labelSlots.forEach((slot, i) => (slot.textContent = i % step === 0 && points.length - i >= step ? points[i].axisLabel : ''));
  });
  observer.observe(labels);

  let active = -1;
  function show(index) {
    if (active >= 0) columns[active].classList.remove('is-active');
    active = Math.max(0, Math.min(points.length - 1, index));
    const p = points[active];
    columns[active].classList.add('is-active');
    tooltip.replaceChildren(h('strong', {}, p.text), h('span', {}, p.name), p.detail ? h('span', { class: 'muted' }, p.detail) : null);
    tooltip.hidden = false;
    sized(tooltip, '--tip-at', (active + 0.5) / points.length);
    tooltip.classList.toggle('tip-left', active > points.length / 2);
  }
  function hide() {
    if (active >= 0) columns[active].classList.remove('is-active');
    active = -1;
    tooltip.hidden = true;
  }
  // La columna más cercana al puntero, aunque no esté justo encima de la barra.
  function fromPointer(event) {
    const rect = plot.getBoundingClientRect();
    show(Math.floor(((event.clientX - rect.left) / rect.width) * points.length));
  }
  plot.addEventListener('pointermove', fromPointer);
  plot.addEventListener('pointerdown', fromPointer);
  plot.addEventListener('pointerleave', () => {
    if (document.activeElement !== plot) hide();
  });
  plot.addEventListener('focus', () => show(active >= 0 ? active : points.length - 1));
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (event) => {
    const moves = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: points.length - 1 };
    if (event.key === 'Escape') return hide();
    if (!(event.key in moves)) return;
    event.preventDefault();
    show(moves[event.key]);
  });

  // La tabla va dentro de un div: una tabla no respeta el alto de 1px de .visually-hidden.
  const table = h(
    'div',
    { class: 'visually-hidden' },
    h(
      'table',
      {},
      h('caption', {}, title),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Fecha'), h('th', { scope: 'col' }, 'Valor'))),
      h(
        'tbody',
        {},
        points.map((p) => h('tr', {}, h('th', { scope: 'row' }, p.name), h('td', {}, [p.text, p.detail ? `, ${p.detail}` : '']))),
      ),
    ),
  );
  figure.append(h('div', { class: 'col-chart' }, axis, plot, h('span', {}), labels), table);
  return figure;
}

// Dato principal de un tablero: etiqueta, valor y una nota opcional.
export function statTile({ label, value, note }) {
  return h(
    'div',
    { class: 'stat-tile' },
    h('p', { class: 'stat-label' }, label),
    h('p', { class: 'stat-value' }, value),
    note ? h('p', { class: 'stat-note muted small' }, note) : null,
  );
}
