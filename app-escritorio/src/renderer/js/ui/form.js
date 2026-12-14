import { h } from './dom.js';
import { field } from './field.js';
import { openModal } from './modal.js';
import { ApiError } from '../api.js';
import { passwordProblem } from '../shared/passwords.js';

export const required = (message) => (value) => (String(value ?? '').trim() ? '' : message);

export function passwordInput(autocomplete) {
  return h('input', { class: 'input', type: 'password', autocomplete, maxlength: 128 });
}

// Clave y su repetición. check revisa la primera; mismatch es el aviso si no coinciden.
export function passwordPairDefs({
  name,
  label,
  repeatName,
  repeatLabel,
  hint,
  autocomplete = 'new-password',
  check = passwordProblem,
  mismatch = 'Las dos claves no coinciden. Escribirlas de nuevo.',
}) {
  return [
    { name, label, input: passwordInput(autocomplete), hint, check },
    { name: repeatName, label: repeatLabel, input: passwordInput(autocomplete), check: (v, all) => (v === all[name] ? '' : mismatch) },
  ];
}

// Campos de un formulario con su validación junto al campo (RD-22). defs: [{ name, label, input, hint?, control?,
// check(value, values) -> mensaje o '' }]. control es el componente propio (como un select) si el campo no es un input.
// plain: el control ya trae su texto (una casilla) y va sin etiqueta aparte; su aviso va debajo.
export function formFields(defs) {
  const items = defs.map((d) => ({
    ...d,
    ui: d.plain ? plainField(d.control, d.hint) : field({ label: d.label, control: d.control ?? d.input, hint: d.hint }),
  }));
  const valueOf = (item) => (item.control ? item.control.value : item.input.value);
  const focus = (item) => (item.control ?? item.input).focus();
  const fieldValues = () => Object.fromEntries(items.map((item) => [item.name, valueOf(item)]));
  const mark = (item, message) => {
    item.marked = Boolean(message);
    item.ui.setError(message);
  };
  // Un campo ya marcado se vuelve a revisar al escribir: el aviso cambia o se quita apenas se corrige, sin esperar a
  // Guardar. Uno sin marcar no avisa mientras se escribe por primera vez.
  for (const item of items) {
    item.ui.el.addEventListener('input', () => {
      if (item.marked) mark(item, item.check?.(valueOf(item), fieldValues()) ?? '');
    });
  }
  return {
    els: items.map((item) => item.ui.el),
    // Muestra u oculta un campo. Uno oculto no se revisa ni marca error.
    show(name, visible) {
      const item = items.find((i) => i.name === name);
      item.ui.el.hidden = !visible;
      if (!visible) mark(item, '');
    },
    values: fieldValues,
    // Marca cada campo y pone el foco en el primero con problema. Devuelve true si todo está bien.
    validate() {
      const values = this.values();
      let first = null;
      for (const item of items) {
        if (item.ui.el.hidden) continue;
        const problem = item.check?.(valueOf(item), values) ?? '';
        mark(item, problem);
        if (problem && !first) first = item;
      }
      if (first) focus(first);
      return !first;
    },
    // Un error de la capa de datos que nombra un campo va junto a ese campo. Devuelve false si no es de un campo.
    showError(error) {
      const item = error instanceof ApiError && error.field ? items.find((i) => i.name === error.field) : null;
      if (!item) return false;
      mark(item, error.message);
      focus(item);
      return true;
    },
    focusFirst: () => focus(items[0]),
  };
}

function plainField(control, hint) {
  const error = h('p', { class: 'field-error', 'aria-live': 'polite' });
  return {
    el: h('div', { class: 'field' }, control.el, hint ? h('p', { class: 'field-hint' }, hint) : null, error),
    setError: (message) => {
      error.textContent = message ?? '';
    },
  };
}

// Modal con campos: valida en la pantalla, y lo que rechaza la capa de datos aparece junto al campo (RD-22, RD-32).
// send recibe los valores y lo que devuelve pasa a done, que corre al guardar, antes de cerrar el modal.
// Devuelve una promesa que se cumple al cerrarse el modal, con lo que devolvió send o null si no se guardó: así el paso
// siguiente puede abrir otro modal sin quedar encima de este (RD-17).
// intro: un texto, que va en un párrafo, o elementos ya hechos. grid pone los campos en dos columnas, para los modales
// grandes. danger: la acción anula y va en rojo, con confirmación.
// onReady recibe los campos ya dibujados, para mostrar u ocultar uno según lo que se elige en otro.
// busyLabel y onBusyCancel pasan al modal (ver openModal).
export function openFormModal({
  title,
  size,
  defs,
  submitLabel,
  busyLabel,
  onBusyCancel,
  intro = null,
  grid = false,
  danger = false,
  onReady,
  send,
  done,
}) {
  return new Promise((resolve) => {
    const fields = formFields(defs);
    let saved = null;
    const modal = openModal({
      title,
      size,
      submitLabel,
      busyLabel,
      onBusyCancel,
      danger,
      check: () => fields.validate(),
      body: h(
        'div',
        { class: 'stack' },
        typeof intro === 'string' ? h('p', {}, intro) : intro,
        grid ? h('div', { class: 'form-grid' }, fields.els) : fields.els,
      ),
      onSubmit: async () => {
        if (!fields.validate()) return false;
        let result;
        try {
          result = await send(fields.values());
        } catch (error) {
          if (fields.showError(error)) return false;
          throw error;
        }
        saved = result;
        done?.(result);
        return true;
      },
      onClose: () => resolve(saved),
    });
    if (!modal) resolve(null);
    else onReady?.(fields);
  });
}
