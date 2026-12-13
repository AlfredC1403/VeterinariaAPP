// Recorrido guiado (plan, Fase 11): un globo con el paso y un recuadro sobre lo que hay que tocar. No oscurece ni bloquea
// la pantalla: la tarea se hace de verdad mientras se sigue. El recorrido no guarda nada; solo abre la pantalla de un paso.
import { h, uid } from './dom.js';
import { toast } from './toast.js';
import { focusOpenModal } from './modal.js';
import { HELP_GUIDES } from '../help/pages.js';
import { tourOf } from '../help/tours.js';
import { awayNote, moveStep, onScreen, placeBubble, stepLabel, TARGET_MISSING, textMatches, tourKeyAction } from '../shared/tour.js';

// Separación entre lo señalado, el recuadro y el globo, en píxeles. Sale de --tour-gap en tokens.css.
const gapPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tour-gap'));

let current = null;

function scopeOf(where) {
  if (where === 'menu') return document.querySelector('.sidebar');
  if (where === 'modal') return [...document.querySelectorAll('.modal-backdrop .modal')].at(-1) ?? null;
  return document.getElementById('main');
}

const visible = (el) => el.getClientRects().length > 0 && !el.closest('[hidden]');

// Primer elemento visible que cumple el selector y, si el paso lo pide, empieza con el texto.
function findTarget(target) {
  const scope = scopeOf(target.in);
  if (!scope) return null;
  for (const el of scope.querySelectorAll(target.css)) {
    if (!visible(el)) continue;
    if (target.text === undefined) return el;
    const source = target.textOf ? el.querySelector(target.textOf) : el;
    if (source && textMatches(source.textContent, target.text)) return el;
  }
  return null;
}

// Rectángulo de lo señalado. withNext suma el elemento de abajo que lo acompaña, como la diferencia bajo lo contado.
function rectOf(el, target) {
  const rect = el.getBoundingClientRect();
  const next = target.withNext && el.nextElementSibling?.matches(target.withNext) ? el.nextElementSibling : null;
  if (!next) return rect;
  const extra = next.getBoundingClientRect();
  const top = Math.min(rect.top, extra.top);
  const left = Math.min(rect.left, extra.left);
  return {
    top,
    left,
    width: Math.max(rect.right, extra.right) - left,
    height: Math.max(rect.bottom, extra.bottom) - top,
  };
}

// Cambia el texto solo si es otro: dentro de una región aria-live, reasignarlo igual hace que se vuelva a leer.
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Devuelve el foco a donde se estaba trabajando. Con una ventana abierta, a su último campo usado o al primero, para que
// Enter y Tab sigan siendo de la ventana.
function returnFocus(state) {
  const modal = scopeOf('modal');
  const last = state.lastFocus;
  if (last?.isConnected && visible(last) && (!modal || modal.contains(last))) last.focus();
  else if (modal) focusOpenModal();
  else document.getElementById('main')?.focus();
}

export function startTour(guideKey) {
  const tour = tourOf(guideKey);
  const guide = HELP_GUIDES.find((g) => g.key === guideKey);
  if (!tour || !guide) return;
  endTour({ quiet: true });

  const titleId = uid('tour-title');
  const progress = h('p', { class: 'tour-progress' });
  const text = h('p', { class: 'tour-text' });
  const note = h('p', { class: 'tour-note', hidden: true });
  const exit = h('button', { type: 'button', class: 'btn btn-small', onclick: () => endTour() }, 'Salir del recorrido');
  const previous = h('button', { type: 'button', class: 'btn btn-small', onclick: () => go('previous') }, 'Anterior');
  const next = h('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => go('next') });
  const bubble = h(
    'section',
    { class: 'tour', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': titleId },
    h('p', { class: 'tour-kicker' }, 'Recorrido guiado'),
    h('h2', { id: titleId }, guide.title),
    // El paso nuevo se anuncia al cambiar, sin mover el foco de donde se está trabajando.
    h('div', { 'aria-live': 'polite' }, progress, text, note),
    h('div', { class: 'tour-actions' }, exit, h('div', { class: 'tour-actions-end' }, previous, next)),
    // En una línea: con la ventana Cobrar abierta en 1366x768, el globo cabe debajo de ella por pocos píxeles.
    h('p', { class: 'tour-keys' }, 'Alt+→: siguiente. Alt+←: anterior. Alt+S: salir.'),
  );
  const ring = h('div', { class: 'tour-ring', 'aria-hidden': 'true', hidden: true });
  // Una ventana abierta es aria-modal: el lector de pantalla no lee nada fuera de ella, así que el paso se anuncia
  // también desde adentro.
  const announcer = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  bubble.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // Esc dentro del globo sale del recorrido; no cierra la ventana que esté abierta detrás.
    event.preventDefault();
    event.stopPropagation();
    endTour();
  });

  const controller = new AbortController();
  const lastFocus = document.activeElement === document.body ? null : document.activeElement;
  const state = { tour, bubble, ring, announcer, controller, index: 0, scrolled: null, frame: 0, observer: null, lastFocus };
  current = state;

  function go(action) {
    const index = moveStep(state.index, tour.steps.length, action);
    if (index === null) {
      endTour();
      toast('Recorrido terminado.');
      return;
    }
    show(index);
    if (bubble.contains(document.activeElement) && scopeOf('modal')) returnFocus(state);
  }

  function show(index) {
    state.index = index;
    state.scrolled = null;
    const step = tour.steps[index];
    progress.textContent = stepLabel(index, tour.steps.length);
    text.textContent = step.text;
    previous.disabled = index === 0;
    next.textContent = index === tour.steps.length - 1 ? 'Terminar' : 'Siguiente';
    // Abre la pantalla del paso solo si no hay una ventana abierta: lo escrito en ella no se pierde.
    if (step.href && !onScreen(step, location.hash) && !document.querySelector('.modal-backdrop')) location.hash = step.href;
    schedule();
  }

  function schedule() {
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      place();
    });
  }

  function place() {
    if (current !== state) return;
    const step = tour.steps[state.index];
    const modal = scopeOf('modal');
    const here = onScreen(step, location.hash);
    const target = here ? findTarget(step.target) : null;
    const message = target ? '' : here ? (step.missing ?? TARGET_MISSING) : awayNote(step, Boolean(modal));
    setText(note, message);
    if (note.hidden !== Boolean(target)) note.hidden = Boolean(target);
    if (modal && announcer.parentNode !== modal) modal.append(announcer);
    else if (!modal) announcer.remove();
    setText(announcer, [progress.textContent, text.textContent, message].filter(Boolean).join(' '));
    ring.hidden = !target;
    // Se desplaza una vez por elemento: si la pantalla se redibuja, el elemento nuevo vuelve a quedar a la vista.
    if (target && state.scrolled !== target) {
      state.scrolled = target;
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const gap = gapPx();
    const rect = target ? rectOf(target, step.target) : null;
    const ringRect = rect
      ? { top: rect.top - gap / 2, left: rect.left - gap / 2, width: rect.width + gap, height: rect.height + gap }
      : null;
    if (ringRect) {
      Object.assign(ring.style, {
        top: `${ringRect.top}px`,
        left: `${ringRect.left}px`,
        width: `${ringRect.width}px`,
        height: `${ringRect.height}px`,
      });
    }
    const box = bubble.getBoundingClientRect();
    const around = (r) =>
      placeBubble({
        target: r,
        bubble: { width: box.width, height: box.height },
        viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
        gap,
      });
    // Dentro de una ventana, el globo va afuera de ella si cabe, para no tapar sus botones.
    const inModal = target?.closest('.modal');
    let spot = around(inModal ? inModal.getBoundingClientRect() : ringRect);
    if (inModal && spot.side === 'corner') spot = around(ringRect);
    bubble.style.top = `${spot.top}px`;
    bubble.style.left = `${spot.left}px`;
    bubble.dataset.side = spot.side;
    if (target) bubble.dataset.target = 'found';
    else delete bubble.dataset.target;
  }

  // Lo señalado puede aparecer, moverse o desaparecer en cualquier momento: al abrir una ventana, al agregar una línea.
  const ours = (r) =>
    bubble.contains(r.target) || r.target === ring || r.target === announcer || [...r.addedNodes, ...r.removedNodes].includes(announcer);
  state.observer = new MutationObserver((records) => {
    if (!records.every(ours)) schedule();
  });
  state.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  const signal = controller.signal;
  window.addEventListener('resize', schedule, { signal });
  window.addEventListener('hashchange', schedule, { signal });
  document.addEventListener('scroll', schedule, { signal, capture: true, passive: true });
  document.addEventListener(
    'focusin',
    (event) => {
      if (!bubble.contains(event.target)) state.lastFocus = event.target;
    },
    { signal },
  );
  // En captura, antes que los atajos de cada pantalla.
  document.addEventListener(
    'keydown',
    (event) => {
      const action = tourKeyAction(event);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'exit') endTour();
      else go(action);
    },
    { signal, capture: true },
  );

  document.body.append(ring, bubble);
  show(0);
  next.focus();
}

// quiet: sin aviso ni cambio de foco, al cerrar la sesión o al empezar otro recorrido.
export function endTour({ quiet = false } = {}) {
  const state = current;
  if (!state) return;
  current = null;
  const hadFocus = state.bubble.contains(document.activeElement);
  state.controller.abort();
  state.observer.disconnect();
  cancelAnimationFrame(state.frame);
  state.bubble.remove();
  state.ring.remove();
  state.announcer.remove();
  if (!quiet && hadFocus) returnFocus(state);
}
