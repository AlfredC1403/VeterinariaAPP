// Impresora del ticket (plan, Fase 8): qué impresora de Windows usa la app, el ancho del papel, un ticket de prueba y la
// vista previa. La puede cambiar el cajero, porque el administrador no está en las tres sucursales.
import { h } from '../ui/dom.js';
import { openFormModal } from '../ui/form.js';
import { createSelect } from '../ui/select.js';
import { errorState, loadingState } from '../ui/states.js';
import { toast } from '../ui/toast.js';
import { ApiError, call } from '../api.js';
import { reportError } from '../errors.js';
import { formatMillimeters } from '../shared/format.js';
import { WHOLE_TEXT_MAX, wholeNumber } from '../shared/branch-settings.js';
import {
  BIG_SCALE,
  RULE_STYLES,
  rowDisplayText,
  sampleSale,
  TEST_TICKET_TITLE,
  ticketColumns,
  ticketRows,
  ticketWidthProblem,
} from '../shared/ticket.js';
import { REPEAT_PRINT_MS } from './ticket.js';

// Valor de Sin impresora: no es texto, así que no choca con una impresora que se llame igual.
const NONE = Symbol('sin impresora');
const NONE_LABEL = 'Sin impresora';
const NO_PRINTERS_HINT = 'Windows no tiene impresoras instaladas. Instalar la impresora con su programa y volver a abrir esta ventana.';

// Un renglón de la vista previa con el estilo que lleva en papel: las líneas se dibujan y el total va a doble tamaño.
function previewRow(row) {
  const cls = `ticket-row ticket-row--${row.style}`;
  if (RULE_STYLES.has(row.style)) return h('div', { class: cls, 'aria-hidden': 'true' });
  return h('div', { class: cls }, rowDisplayText(row) || ' ');
}

// La vista previa mide lo que el papel: tantas letras de ancho como el renglón y el total con su tamaño de impresión.
function previewBox(rows, widthMm) {
  const box = h('div', { class: 'ticket-preview', tabindex: '0', 'aria-label': 'Vista previa del ticket' }, ...rows.map(previewRow));
  box.style.setProperty('--ticket-cols', String(ticketColumns(widthMm)));
  box.style.setProperty('--ticket-big-scale', String(BIG_SCALE));
  return box;
}

export const PRINTER_GONE =
  'Windows ya no tiene esta impresora. Revisar que esté conectada y encendida, o elegir otra. El ancho del papel se puede cambiar igual.';

function printerDefs(current, printers) {
  const options = [
    { value: NONE, label: NONE_LABEL, detail: 'Las ventas se guardan sin imprimir' },
    ...printers.map((p) => ({ value: p.name, label: p.name, detail: p.isDefault ? 'Predeterminada de Windows' : '' })),
  ];
  // Si la impresora guardada ya no está en Windows, sigue en la lista para que se vea cuál era.
  if (current.printerName !== null && !printers.some((p) => p.name === current.printerName)) {
    options.push({ value: current.printerName, label: current.printerName, detail: 'Windows ya no la tiene' });
  }
  const printer = createSelect({ ariaLabel: 'Impresora', options, value: current.printerName ?? NONE });
  return [
    {
      name: 'printerName',
      label: 'Impresora',
      control: printer,
      hint: printers.length ? 'La térmica donde sale el ticket al cobrar.' : NO_PRINTERS_HINT,
      check: (v) => (v ? '' : 'Elegir una impresora, o Sin impresora.'),
    },
    {
      name: 'ticketWidthMm',
      label: 'Ancho del papel (mm)',
      input: h('input', { class: 'input', inputmode: 'numeric', maxlength: WHOLE_TEXT_MAX, value: String(current.ticketWidthMm) }),
      hint: 'De 58 a 80. El rollo más común es de 80 mm.',
      check: (v) => ticketWidthProblem(wholeNumber(v)),
    },
  ];
}

export function renderPrinter(main, { user }) {
  const content = h('div', { class: 'stack' });
  let current = null;
  let busy = false;
  let testPrintedAt = 0;
  const editButton = h(
    'button',
    { type: 'button', class: 'btn btn-primary', 'aria-disabled': 'true', onclick: () => edit() },
    'Cambiar impresora',
  );

  async function load() {
    current = null;
    editButton.setAttribute('aria-disabled', 'true');
    content.replaceChildren(loadingState('Cargando la impresora...'));
    try {
      current = await call('printer.get');
      draw();
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      content.replaceChildren(errorState({ retry: load }));
    }
  }

  async function printTest(button) {
    if (busy || Date.now() - testPrintedAt < REPEAT_PRINT_MS) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Imprimiendo...';
    try {
      await call('printer.test');
      testPrintedAt = Date.now();
      toast('Ticket de prueba enviado a la impresora.');
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      else toast(error.message, { type: 'error' });
    } finally {
      busy = false;
      button.removeAttribute('aria-disabled');
      button.textContent = 'Imprimir ticket de prueba';
    }
  }

  // Revisa aparte si Windows todavía tiene la impresora guardada; si no da la lista, no avisa nada.
  async function warnIfGone(printerName, gone) {
    try {
      const { printers } = await call('printer.list');
      if (current?.printerName === printerName && !printers.some((p) => p.name === printerName)) {
        gone.textContent = PRINTER_GONE;
        gone.hidden = false;
      }
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
    }
  }

  function draw() {
    const s = current;
    editButton.removeAttribute('aria-disabled');
    const gone = h('p', { class: 'form-warning', role: 'status', hidden: true });
    if (s.printerName) warnIfGone(s.printerName, gone);
    const testButton = h(
      'button',
      { type: 'button', class: 'btn', onclick: (event) => printTest(event.currentTarget) },
      'Imprimir ticket de prueba',
    );
    const preview = ticketRows(sampleSale({ userName: user.fullName ?? user.username, now: new Date() }), {
      branchName: s.branchName,
      widthMm: s.ticketWidthMm,
      title: TEST_TICKET_TITLE,
    });
    content.replaceChildren(
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'printer-title' },
        h('h2', { id: 'printer-title' }, 'Impresora del ticket'),
        h(
          'dl',
          { class: 'facts' },
          h('dt', {}, 'Impresora'),
          h('dd', {}, s.printerName ?? `${NONE_LABEL}: las ventas se guardan sin imprimir ticket.`),
          h('dt', {}, 'Ancho del papel'),
          h('dd', {}, `${formatMillimeters(s.ticketWidthMm)}, ${ticketColumns(s.ticketWidthMm)} letras por renglón`),
        ),
        gone,
        s.printerName ? h('div', { class: 'actions-row' }, testButton) : null,
      ),
      h(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'ticket-preview-title' },
        h('h2', { id: 'ticket-preview-title' }, 'Vista previa'),
        h('p', { class: 'muted' }, 'Así sale el ticket con este ancho. Los productos son de ejemplo.'),
        previewBox(preview, s.ticketWidthMm),
      ),
    );
  }

  async function edit() {
    if (!current || busy) return;
    let printers;
    busy = true;
    try {
      printers = (await call('printer.list')).printers;
    } catch (error) {
      if (!(error instanceof ApiError)) reportError(error);
      else toast(error.message, { type: 'error' });
      return;
    } finally {
      busy = false;
    }
    openFormModal({
      title: 'Cambiar impresora',
      size: 'sm',
      submitLabel: 'Guardar',
      defs: printerDefs(current, printers),
      send: (v) =>
        call('printer.update', { printerName: v.printerName === NONE ? null : v.printerName, ticketWidthMm: wholeNumber(v.ticketWidthMm) }),
      done: (saved) => {
        const changed = saved.printerName !== current.printerName || saved.ticketWidthMm !== current.ticketWidthMm;
        current = saved;
        if (!changed) return;
        toast('Impresora guardada.');
        draw();
      },
    });
  }

  main.replaceChildren(h('div', { class: 'page-head' }, h('h1', { tabindex: '-1' }, 'Impresora'), editButton), content);
  load();
}
