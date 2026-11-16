import { field } from './field.js';
import { ApiError } from '../api.js';

// Campos de un formulario con su validación junto al campo (RD-22). defs: [{ name, label, input, hint?, control?,
// check(value, values) -> mensaje o '' }]. control es el componente propio (como un select) si el campo no es un input.
export function formFields(defs) {
  const items = defs.map((d) => ({ ...d, ui: field({ label: d.label, control: d.control ?? d.input, hint: d.hint }) }));
  const valueOf = (item) => (item.control ? item.control.value : item.input.value);
  const focus = (item) => (item.control ?? item.input).focus();
  return {
    els: items.map((item) => item.ui.el),
    values: () => Object.fromEntries(items.map((item) => [item.name, valueOf(item)])),
    // Marca cada campo y pone el foco en el primero con problema. Devuelve true si todo está bien.
    validate() {
      const values = this.values();
      let first = null;
      for (const item of items) {
        const problem = item.check?.(valueOf(item), values) ?? '';
        item.ui.setError(problem);
        if (problem && !first) first = item;
      }
      if (first) focus(first);
      return !first;
    },
    // Un error de la capa de datos que nombra un campo va junto a ese campo. Devuelve false si no es de un campo.
    showError(error) {
      const item = error instanceof ApiError && error.field ? items.find((i) => i.name === error.field) : null;
      if (!item) return false;
      item.ui.setError(error.message);
      focus(item);
      return true;
    },
    focusFirst: () => focus(items[0]),
  };
}
