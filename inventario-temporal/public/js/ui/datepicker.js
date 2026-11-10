import { clear, h, uid } from './dom.js';
import { icon } from './icons.js';
import { createPopover } from './popover.js';
import {
  MONTHS,
  addMonths,
  addYears,
  cleanPastedDate,
  dayKeyTarget,
  fromIso,
  monthKeyTarget,
  monthTitle,
  toIso,
} from '../shared/calendar.js';

const DOW = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'];

// Campo de fecha aaaa-mm-dd que se puede escribir o elegir en el calendario, que se abre
// con el icono de la derecha o con Alt+Flecha abajo. `today` devuelve la fecha local de la sucursal; se pide en cada uso para que sirva después de medianoche.
// Un clic en el texto no abre el calendario: abrirlo mueve el foco a los días y cortaría lo que se escribe.
export function createDatePicker({ id = uid('date'), value = '', today, onChange, ariaLabel, label } = {}) {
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
      'aria-label': label ? `Abrir calendario de ${label}` : 'Abrir calendario',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-controls': popupId,
    },
    icon('calendar'),
  );
  const titleText = h('span', { 'aria-live': 'polite' });
  const titleHint = h('span', { class: 'visually-hidden' });
  const title = h('button', { type: 'button', class: 'datepicker-title' }, titleHint, titleText);
  const prev = h('button', { type: 'button', class: 'icon-button datepicker-nav' }, icon('chevronLeft'));
  const next = h('button', { type: 'button', class: 'icon-button datepicker-nav' }, icon('chevronRight'));
  const body = h('div', { class: 'datepicker-body', role: 'group' });
  const todayButton = h('button', { type: 'button', class: 'btn btn-link' }, 'Hoy');
  const clearButton = h('button', { type: 'button', class: 'btn btn-link' }, 'Borrar');
  const popup = h(
    'div',
    { id: popupId, class: 'datepicker-popup', role: 'dialog', 'aria-label': 'Elegir fecha', hidden: true },
    h('div', { class: 'datepicker-head' }, prev, title, next),
    body,
    h('div', { class: 'datepicker-foot' }, clearButton, todayButton),
  );
  const control = h('div', { class: 'datepicker-control' }, input, button);
  const root = h('div', { class: 'datepicker' }, control, popup);
  const popover = createPopover({ root, popup, onOutside: () => closePopup({ focusInput: false }) });
  let focusDate = null;
  let view = 'days';
  let open = false;

  function dayButton(date, todayIso) {
    const iso = toIso(date);
    const isFocus = iso === toIso(focusDate);
    return h(
      'button',
      {
        type: 'button',
        class: 'datepicker-day',
        tabindex: isFocus ? '0' : '-1',
        'aria-pressed': iso === input.value.trim() ? 'true' : 'false',
        'aria-current': iso === todayIso ? 'date' : null,
        'aria-label': iso,
        dataset: { iso },
        onclick: () => setValue(iso),
      },
      String(date.getUTCDate()),
    );
  }

  function renderDays() {
    const year = focusDate.getUTCFullYear();
    const month = focusDate.getUTCMonth();
    titleHint.textContent = 'Elegir otro mes: ';
    titleText.textContent = monthTitle(focusDate);
    title.setAttribute('aria-expanded', 'false');
    prev.setAttribute('aria-label', 'Mes anterior');
    next.setAttribute('aria-label', 'Mes siguiente');
    body.className = 'datepicker-body datepicker-days';
    body.setAttribute('aria-label', monthTitle(focusDate));
    clear(body);
    DOW.forEach((d) => body.append(h('span', { class: 'dow', 'aria-hidden': 'true' }, d)));
    const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
    for (let i = 0; i < offset; i += 1) body.append(h('span'));
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const todayIso = today();
    for (let day = 1; day <= days; day += 1) body.append(dayButton(new Date(Date.UTC(year, month, day)), todayIso));
  }

  function renderMonths() {
    const year = focusDate.getUTCFullYear();
    const selected = fromIso(input.value.trim());
    titleHint.textContent = 'Volver a los días: ';
    titleText.textContent = String(year);
    title.setAttribute('aria-expanded', 'true');
    prev.setAttribute('aria-label', 'Año anterior');
    next.setAttribute('aria-label', 'Año siguiente');
    body.className = 'datepicker-body datepicker-months';
    body.setAttribute('aria-label', String(year));
    clear(body);
    MONTHS.forEach((name, month) => {
      const isSelected = selected?.getUTCFullYear() === year && selected.getUTCMonth() === month;
      body.append(
        h(
          'button',
          {
            type: 'button',
            class: 'datepicker-month',
            tabindex: month === focusDate.getUTCMonth() ? '0' : '-1',
            'aria-pressed': isSelected ? 'true' : 'false',
            'aria-label': `${name} ${year}`,
            onclick: () => showDays(addMonths(focusDate, month - focusDate.getUTCMonth())),
          },
          name,
        ),
      );
    });
  }

  function render() {
    if (view === 'days') renderDays();
    else renderMonths();
  }

  function focusCurrent() {
    body.querySelector('[tabindex="0"]')?.focus();
  }

  function move(date) {
    focusDate = date;
    render();
    focusCurrent();
  }

  function showDays(date) {
    view = 'days';
    move(date);
  }

  function showMonths() {
    view = 'months';
    move(focusDate);
  }

  // Con el teclado se marca el popup para que el día con foco muestre el anillo aunque el navegador no lo marque.
  function openPopup({ keyboard = false } = {}) {
    focusDate = fromIso(input.value.trim()) ?? fromIso(today()) ?? new Date();
    view = 'days';
    open = true;
    if (keyboard) popup.dataset.keyboard = 'true';
    else delete popup.dataset.keyboard;
    button.setAttribute('aria-expanded', 'true');
    render();
    popover.show();
    focusCurrent();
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

  function setValue(iso) {
    input.value = iso;
    closePopup();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(iso);
  }

  // Un solo Esc para todo el control, sin importar dónde está el foco, para que no llegue al modal.
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    event.stopPropagation();
    if (view === 'months' && popup.contains(event.target)) showDays(focusDate);
    else closePopup();
  });

  popup.addEventListener('keydown', (event) => {
    popup.dataset.keyboard = 'true';
    if (!body.contains(event.target) || event.target === body) return;
    const target = view === 'days' ? dayKeyTarget(focusDate, event) : monthKeyTarget(focusDate, event);
    if (!target) return;
    event.preventDefault();
    move(target);
  });
  popup.addEventListener('mousedown', () => delete popup.dataset.keyboard);
  title.addEventListener('click', () => (view === 'days' ? showMonths() : showDays(focusDate)));
  prev.addEventListener('click', () => move(view === 'days' ? addMonths(focusDate, -1) : addYears(focusDate, -1)));
  next.addEventListener('click', () => move(view === 'days' ? addMonths(focusDate, 1) : addYears(focusDate, 1)));
  todayButton.addEventListener('click', () => setValue(today()));
  clearButton.addEventListener('click', () => setValue(''));
  // Al presionar el icono con Enter o Espacio el clic llega con detail 0.
  button.addEventListener('click', (event) => (open ? closePopup() : openPopup({ keyboard: event.detail === 0 })));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      openPopup({ keyboard: true });
    }
  });
  // Escribir en el campo con el calendario abierto lo cierra: el calendario mostraría otra fecha.
  input.addEventListener('input', () => closePopup({ focusInput: false }));
  // El texto pegado entra sin espacios; maxlength cortaría una fecha pegada con un espacio adelante.
  // insertText lo inserta como si se escribiera, así el navegador dispara input y change al salir.
  input.addEventListener('paste', (event) => {
    event.preventDefault();
    document.execCommand('insertText', false, cleanPastedDate(event.clipboardData?.getData('text')));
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
