import { h } from './dom.js';

// Opciones de Mostrar en las listas con registros que se desactivan: productos, servicios y usuarios.
export const STATUS_OPTIONS = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Desactivados' },
  { value: 'all', label: 'Todos' },
];

// Campo de texto de una línea sin las sugerencias del navegador: la búsqueda de una lista y los campos de sus formularios.
export function textInput(attrs) {
  return h('input', { class: 'input', type: 'text', autocomplete: 'off', ...attrs });
}
