import { clear, h, uid } from './dom.js';
import { icon } from './icons.js';
import { createPopover } from './popover.js';

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const DOW = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'];

function pad(n) {
  return String(n).padStart(2, '0');
}
function toIso(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
function fromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return toIso(date) === iso ? date : null;
}
function addDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}
function addMonths(date, months) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return d;
}

// Campo de fecha aaaa-mm-dd que se puede escribir o elegir en el calendario, que se abre
// con el icono de la derecha o con Alt+Flecha abajo. `today` es la fecha local de la sucursal.
// Un clic en el texto no abre el calendario: abrirlo mueve el foco a los días y cortaría lo que se escribe.
export function createDatePicker({ id = uid('date'), value = '', today, onChange, ariaLabel } = {}) {
  const popupId = `${id}-calendar`;
  const input = h('input', {
    id,
    class: 'datepicker-input',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    placeholder: 'aaaa-mm-dd',
    maxlength: 10,
    value: value ?? '',
    'aria-label': ariaLabel,
  });
  const button = h(
    'button',
    {
      type: 'button',
      class: 'datepicker-toggle',
      'aria-label': 'Abrir calendario',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-controls': popupId,
    },
    icon('calendar'),
  );
  const title = h('span', { 'aria-live': 'polite' });
  const grid = h('div', { class: 'datepicker-grid', role: 'grid' });
  const prev = h('button', { type: 'button', class: 'btn btn-small btn-link', 'aria-label': 'Mes anterior' }, 'Anterior');
  const next = h('button', { type: 'button', class: 'btn btn-small btn-link', 'aria-label': 'Mes siguiente' }, 'Siguiente');
  const popup = h(
    'div',
    { id: popupId, class: 'datepicker-popup', role: 'dialog', 'aria-label': 'Elegir fecha', hidden: true },
    h('div', { class: 'datepicker-head' }, prev, title, next),
    grid,
  );
  const control = h('div', { class: 'datepicker-control' }, input, button);
  const root = h('div', { class: 'datepicker' }, control, popup);
  const popover = createPopover({ root, popup, onOutside: () => closePopup({ focusInput: false }) });
  let focusDate = null;
  let open = false;

  function renderMonth() {
    title.textContent = `${MONTHS[focusDate.getUTCMonth()]} ${focusDate.getUTCFullYear()}`;
    clear(grid);
    DOW.forEach((d) => grid.append(h('span', { class: 'dow', 'aria-hidden': 'true' }, d)));
    const first = new Date(Date.UTC(focusDate.getUTCFullYear(), focusDate.getUTCMonth(), 1));
    const offset = (first.getUTCDay() + 6) % 7;
    for (let i = 0; i < offset; i += 1) grid.append(h('span'));
    const days = new Date(Date.UTC(focusDate.getUTCFullYear(), focusDate.getUTCMonth() + 1, 0)).getUTCDate();
    const selected = input.value;
    for (let day = 1; day <= days; day += 1) {
      const iso = `${focusDate.getUTCFullYear()}-${pad(focusDate.getUTCMonth() + 1)}-${pad(day)}`;
      const isFocus = day === focusDate.getUTCDate();
      grid.append(
        h(
          'button',
          {
            type: 'button',
            class: `datepicker-day${iso === today ? ' today' : ''}`,
            tabindex: isFocus ? '0' : '-1',
            'aria-selected': iso === selected ? 'true' : 'false',
            'aria-label': iso,
            dataset: { iso },
            onclick: () => pick(iso),
          },
          String(day),
        ),
      );
    }
  }

  function focusDay() {
    grid.querySelector('[tabindex="0"]')?.focus();
  }

  function openPopup() {
    focusDate = fromIso(input.value) ?? fromIso(today) ?? new Date();
    open = true;
    button.setAttribute('aria-expanded', 'true');
    renderMonth();
    popover.show();
    focusDay();
  }

  function closePopup({ focusInput = true } = {}) {
    if (!open) return;
    open = false;
    popover.hide();
    button.setAttribute('aria-expanded', 'false');
    if (focusInput) input.focus();
  }

  // Al salir con Tab el calendario se cierra. Se revisa después del evento porque
  // cambiar de mes vuelve a dibujar los días y el foco pasa un momento por fuera.
  root.addEventListener('focusout', () => {
    setTimeout(() => {
      if (open && !root.contains(document.activeElement)) closePopup({ focusInput: false });
    });
  });

  function pick(iso) {
    input.value = iso;
    closePopup();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(iso);
  }

  function move(date) {
    focusDate = date;
    renderMonth();
    focusDay();
  }

  popup.addEventListener('keydown', (event) => {
    const keys = {
      ArrowLeft: () => addDays(focusDate, -1),
      ArrowRight: () => addDays(focusDate, 1),
      ArrowUp: () => addDays(focusDate, -7),
      ArrowDown: () => addDays(focusDate, 7),
      PageUp: () => addMonths(focusDate, -1),
      PageDown: () => addMonths(focusDate, 1),
    };
    if (keys[event.key] && event.target.classList.contains('datepicker-day')) {
      event.preventDefault();
      move(keys[event.key]());
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePopup();
    }
  });
  prev.addEventListener('click', () => move(addMonths(focusDate, -1)));
  next.addEventListener('click', () => move(addMonths(focusDate, 1)));
  button.addEventListener('click', () => (open ? closePopup() : openPopup()));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      openPopup();
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closePopup();
    }
  });
  input.addEventListener('change', () => onChange?.(input.value.trim()));

  return {
    el: root,
    input,
    get value() {
      return input.value.trim();
    },
    set value(v) {
      input.value = v ?? '';
    },
    // Mensaje de validación, o '' si la fecha está vacía o es válida.
    error() {
      const text = input.value.trim();
      if (text === '' || fromIso(text)) return '';
      return /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? `La fecha ${text} no existe. Revisar el día y el mes.`
        : 'Escribir la fecha como aaaa-mm-dd o elegirla en el calendario.';
    },
    setInvalid(invalid) {
      if (invalid) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      control.classList.toggle('invalid', invalid);
    },
  };
}
