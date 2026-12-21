import { h } from './dom.js';
import { dateTimeParts } from '../shared/format.js';

// Fecha y hora de una celda: con poco ancho la hora baja a la línea siguiente y la fecha no se parte en los guiones.
export function dateTimeCell(value) {
  const [date, time] = dateTimeParts(value);
  return h(
    'td',
    { class: 'cell-datetime' },
    h('span', { class: 'nowrap' }, date),
    time ? [' ', h('span', { class: 'nowrap' }, time)] : null,
  );
}
